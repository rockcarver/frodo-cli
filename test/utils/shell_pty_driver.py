#!/usr/bin/env python3
import codecs
import json
import os
import pty
import re
import select
import signal
import sys
import termios
import time

ANSI_ESCAPE_CODES = re.compile(r"\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])")

KEYS = {
    "tab": "\t",
    "up": "\x1b[A",
    "down": "\x1b[B",
    "right": "\x1b[C",
    "left": "\x1b[D",
    "ctrl_c": "\x03",
    "ctrl_d": "\x04",
    "ctrl_r": "\x12",
    "enter": "\r",
    "ctrl_e": "\x05",
    "ctrl_u": "\x15",
    "backspace": "\x7f",
    "escape": "\x1b",
    "space": " ",
}


def strip_ansi(text: str) -> str:
    return ANSI_ESCAPE_CODES.sub("", text).replace("\r", "").replace("\x08", "")


def request_logged(path, matcher):
    """Whether the request log at `path` holds a request whose url the matcher finds.

    The log is a file with one JSON record a line that another process appends to,
    and it is read while that process writes: the last line can be half there. It
    does not parse yet, and the next poll finds it whole, so it is skipped and is
    not an error. A log that is not there yet holds no request.
    """
    try:
        with open(path) as records:
            for line in records:
                if not line.strip():
                    continue
                try:
                    url = json.loads(line)["url"]
                except json.JSONDecodeError:
                    continue
                if matcher.search(url):
                    return True
    except FileNotFoundError:
        pass
    return False


class PtyScenarioRunner:
    def __init__(self, scenario):
        self.command = scenario["command"]
        self.cwd = scenario["cwd"]
        self.home_dir = scenario["homeDir"]
        # The runner's env merges UNDER the scenario env (jest's
        # FRODO_TEST/NO_COLOR must be overridable), but some color
        # detectors (tinyrainbow) disable on mere PRESENCE of NO_COLOR --
        # an empty value does not re-enable color. A scenario value of
        # the DELETE sentinel removes the key from the child's env
        # entirely (unset, not blank).
        self.env = {
            key: value
            for key, value in {**os.environ, **scenario.get("env", {})}.items()
            if value != "__FRODO_PTY_DELETE__"
        }
        self.env["HOME"] = self.home_dir
        self.env["USERPROFILE"] = self.home_dir
        self.actions = scenario["actions"]
        self.scenario_size = scenario.get("size") or {}
        self.output = ""
        # A read of the terminal can end in the middle of a character that is
        # more than one byte (the walls of a frame are three), so the bytes are
        # decoded as a stream: a half character waits for its other half
        # instead of becoming two replacement characters in the capture.
        self.decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        self.lflag_at_read = None
        # Set when a read found nothing more to read, because the child (and
        # with it every other holder of the terminal) has ended.
        self.read_ended = False
        self.captures = {}
        self.child_pid = None
        self.fd = None
        # How the child ended: its exit code, or the signal that killed it.
        # Set by the `wait_exit` action, or by the shutdown when the child
        # ended before it had to stop it.
        self.exit_code = None
        self.exit_signal = None

    def start(self):
        pid, fd = pty.fork()
        if pid == 0:
            os.chdir(self.cwd)
            os.execvpe(self.command[0], self.command, self.env)
        # Pin the terminal size: under jest the driver has no controlling
        # tty, so the forked pty would inherit a default (e.g. 80x24 from
        # the runner); prompts then wrap lines differently than on a
        # developer terminal and captures become width-dependent. A fixed
        # 120x40 keeps scenario frames deterministic everywhere. A scenario
        # that tests what a narrow or short window does names its own `size`
        # ({"cols": 40, "rows": 30}); a member it leaves out stays 120 or 40.
        import fcntl
        import struct
        import termios

        size = self.scenario_size
        fcntl.ioctl(
            fd,
            termios.TIOCSWINSZ,
            struct.pack("HHHH", size.get("rows", 40), size.get("cols", 120), 0, 0),
        )
        self.child_pid = pid
        self.fd = fd

    def _read_once(self, timeout_seconds=0.05, note_mode=False):
        readable, _, _ = select.select([self.fd], [], [], timeout_seconds)
        if self.fd not in readable:
            return False
        try:
            data = os.read(self.fd, 4096)
        except OSError:
            self.read_ended = True
            return False
        if not data:
            self.read_ended = True
            return False
        if note_mode:
            # The line discipline's flags at the instant of the read, before
            # anything else is done with the bytes.
            self.lflag_at_read = termios.tcgetattr(self.fd)[3]
        self.output += self.decoder.decode(data)
        return True

    def _write(self, data):
        # The child may exit mid-scenario (e.g. the flow concluded before
        # every scripted key was spent) -- a write to the closed pty raises
        # EIO. Absorb it like the read path does: the keys are lost, but
        # the capture already reflects the concluded run.
        try:
            os.write(self.fd, data)
        except OSError:
            pass

    def _wait_for_match(self, matcher, plain=False, timeout_ms=10000):
        deadline = time.time() + timeout_ms / 1000.0
        compiled = re.compile(matcher)
        while time.time() < deadline:
            self._read_once()
            haystack = strip_ansi(self.output) if plain else self.output
            if compiled.search(haystack):
                return haystack
            time.sleep(0.02)
        raise TimeoutError(f"Timed out waiting for {matcher}.\nCaptured output:\n{strip_ansi(self.output)}")

    def _send_on_match(self, action):
        # Wait for the regex in the plain output, then answer with `text` in
        # the very pass that read the match: no sleep, no other action
        # between the read and the write. This is how a fast terminal
        # emulator or a pasted key answers a prompt. The terminal's line
        # discipline is read (the master reports the slave's flags) right
        # after the read that brought the match, before the bytes are
        # decoded, so a test can say what the terminal was doing at the
        # instant the prompt was read. The capture of `label` holds the
        # output up to the match and the three flags.
        deadline = time.time() + action.get("timeoutMs", 10000) / 1000.0
        compiled = re.compile(action["regex"])
        lflag = None
        while True:
            if self._read_once(note_mode=True):
                lflag = self.lflag_at_read
            if compiled.search(strip_ansi(self.output)):
                break
            if self.read_ended:
                # An ended child makes every read return at once: without
                # this the loop would spin on the processor until the
                # deadline. Say what happened instead.
                raise RuntimeError(
                    f"The process ended before {action['regex']} appeared.\nCaptured output:\n{strip_ansi(self.output)}"
                )
            if time.time() >= deadline:
                raise TimeoutError(
                    f"Timed out waiting for {action['regex']}.\nCaptured output:\n{strip_ansi(self.output)}"
                )
        if lflag is None:
            # the match was in output read before this action
            lflag = termios.tcgetattr(self.fd)[3]
        text = action.get("text", "")
        if text:
            self._write(text.encode("utf-8"))
        self.captures[action["label"]] = {
            "raw": self.output,
            "plain": strip_ansi(self.output),
            "tty": {
                "echo": bool(lflag & termios.ECHO),
                "icanon": bool(lflag & termios.ICANON),
                "isig": bool(lflag & termios.ISIG),
            },
        }

    def _drain_for(self, duration_ms):
        deadline = time.time() + duration_ms / 1000.0
        while time.time() < deadline:
            self._read_once(0.02)
            time.sleep(0.01)

    def run(self):
        self.start()
        for action in self.actions:
            kind = action["type"]
            if kind == "wait_prompt":
                self._wait_for_match(r">\s$", plain=True, timeout_ms=action.get("timeoutMs", 10000))
            elif kind == "wait_plain":
                self._wait_for_match(action["regex"], plain=True, timeout_ms=action.get("timeoutMs", 10000))
            elif kind == "wait_request":
                deadline = time.time() + action.get("timeoutMs", 10000) / 1000.0
                matcher = re.compile(action["regex"])
                while True:
                    self._read_once()
                    if request_logged(action["path"], matcher):
                        break
                    if time.time() >= deadline:
                        raise TimeoutError(
                            f"Timed out waiting for request {action['regex']}.\n"
                            f"Captured output:\n{strip_ansi(self.output)}"
                        )
                    time.sleep(0.02)
            elif kind == "wait_quiet":
                self._wait_quiet(action.get("quietMs", 200), action.get("timeoutMs", 10000))
            elif kind == "wait_exit":
                self._wait_for_exit(action.get("timeoutMs", 10000))
            elif kind == "clear_output":
                self.output = ""
            elif kind == "send_on_match":
                self._send_on_match(action)
            elif kind == "send":
                self._write(action["text"].encode("utf-8"))
            elif kind == "send_line":
                self._write((action["text"] + "\r").encode("utf-8"))
            elif kind == "key":
                self._write(KEYS[action["name"]].encode("utf-8"))
            elif kind == "sleep":
                self._drain_for(action.get("ms", 100))
            elif kind == "capture":
                self.captures[action["label"]] = {
                    "raw": self.output,
                    "plain": strip_ansi(self.output),
                }
            else:
                raise ValueError(f"Unknown action type: {kind}")

        self._shutdown()
        return {
            "rawOutput": self.output,
            "plainOutput": strip_ansi(self.output),
            "captures": self.captures,
            "exitCode": self.exit_code,
            "exitSignal": self.exit_signal,
        }

    def _wait_quiet(self, quiet_ms, timeout_ms):
        # Reads until the terminal has been silent for `quiet_ms`: whatever the
        # program was drawing has been drawn and read. A burst of keys leaves
        # one frame per key behind; this is how a test waits for the last one
        # without knowing what it looks like. Ends at once when the child has
        # ended (every read then returns without data).
        deadline = time.time() + timeout_ms / 1000.0
        last_data = time.time()
        while time.time() < deadline:
            if self._read_once(0.02):
                last_data = time.time()
            elif self.read_ended or time.time() - last_data >= quiet_ms / 1000.0:
                return
        raise TimeoutError(
            f"The terminal was not quiet for {quiet_ms} ms within {timeout_ms} ms.\nCaptured output:\n{strip_ansi(self.output)}"
        )

    def _wait_for_exit(self, timeout_ms):
        # The child must end by itself: no key is sent, so how it ended is what
        # the command did, not what the shutdown's end-of-input made of it.
        deadline = time.time() + timeout_ms / 1000.0
        while time.time() < deadline:
            self._read_once()
            try:
                waited_pid, status = os.waitpid(self.child_pid, os.WNOHANG)
            except OSError:
                return
            if waited_pid == self.child_pid:
                self._note_exit(status)
                return
            time.sleep(0.02)
        raise TimeoutError(
            f"Timed out waiting for the process to exit.\nCaptured output:\n{strip_ansi(self.output)}"
        )

    def _note_exit(self, status):
        if os.WIFEXITED(status):
            self.exit_code = os.WEXITSTATUS(status)
        elif os.WIFSIGNALED(status):
            self.exit_signal = os.WTERMSIG(status)

    def _shutdown(self):
        try:
            os.write(self.fd, KEYS["ctrl_d"].encode("utf-8"))
        except OSError:
            pass

        deadline = time.time() + 2.0
        while time.time() < deadline:
            self._drain_for(50)
            try:
                waited_pid, status = os.waitpid(self.child_pid, os.WNOHANG)
                if waited_pid == self.child_pid:
                    self._note_exit(status)
                    return
            except OSError:
                return

        try:
            os.write(self.fd, KEYS["ctrl_e"].encode("utf-8"))
            os.write(self.fd, KEYS["ctrl_u"].encode("utf-8"))
            os.write(self.fd, b".exit\r")
        except OSError:
            pass

        deadline = time.time() + 1.0
        while time.time() < deadline:
            self._drain_for(50)
            try:
                waited_pid, status = os.waitpid(self.child_pid, os.WNOHANG)
                if waited_pid == self.child_pid:
                    self._note_exit(status)
                    return
            except OSError:
                return

        try:
            os.kill(self.child_pid, signal.SIGTERM)
        except OSError:
            pass

        try:
            _pid, status = os.waitpid(self.child_pid, 0)
            self._note_exit(status)
        except OSError:
            pass


def main():
    scenario = json.load(sys.stdin)
    result = PtyScenarioRunner(scenario).run()
    sys.stdout.write(json.dumps(result))


if __name__ == "__main__":
    main()