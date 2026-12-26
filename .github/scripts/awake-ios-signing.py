"""Set up Awake Mobile's iOS signing on EAS, answering the CLI's prompts (FDD-0074 §6.9).

`eas build --non-interactive` signs with the certificate EAS already holds for the app and never makes
the first one, or a new one when it expires. `eas credentials:configure-build` does both, but only in
a terminal, so this runs it in one. With a valid certificate and profiles it asks nothing.

It answers only the prompts it knows, and never the one that offers to revoke a certificate: the
Apple team's other apps sign with theirs. Anything else stops the run.

Usage: awake-ios-signing.py <command> [args...], with EXPO_TOKEN, EXPO_ASC_* and EXPO_APPLE_TEAM_* set.
"""

from __future__ import annotations

import datetime
import fcntl
import os
import pty
import re
import select
import signal
import struct
import sys
import termios
import time

# A certificate the team's other apps share is reused only with this long left on it.
MIN_DAYS_LEFT = 90
IDLE_SECONDS = float(os.environ.get("AWAKE_SIGNING_IDLE_SECONDS", "180"))
# The CLI redraws a prompt as it opens; it is answered once it has stopped drawing.
SETTLE_SECONDS = 0.5
MAX_ANSWERS = 12

ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[()][A-Z0-9]|\x1b[78=>]|\x07")
EXPIRES = re.compile(r"Expires:\s+\w{3}, (\d{2} \w{3} \d{4})")
# The CLI's prompts start a line with "? ", and with a tick once answered.
PROMPT = re.compile(r"^\? ", re.MULTILINE)
DONE = "All credentials are ready to build"
DOWN = "\x1b[B"


class Stop(Exception):
    """The CLI asked something this script doesn't answer."""


def answer(screen: str, today: datetime.date) -> tuple[str, str] | None:
    """The keys for the last prompt on screen and what they mean, or None if it asks nothing known."""
    starts = [match.start() for match in PROMPT.finditer(screen)]
    if not starts:
        return None
    screen = screen[starts[-1] :]
    if "Select certificates to revoke" in screen:
        raise Stop("Apple's limit on distribution certificates is reached. Revoke one by hand.")
    if "Select the iOS distribution certificate to use" in screen:
        # The pointer is on "Choose another existing certificate" first; the new one is below it.
        if re.search(r"❯[^\n]*Add a new certificate", screen):
            return "\r", "a new distribution certificate"
        if re.search(r"❯[^\n]*Choose another existing", screen):
            return DOWN, "moving to a new certificate"
        return None
    if "(Y/n)" not in screen:
        return None
    if "Reuse this distribution certificate?" in screen:
        expires = EXPIRES.search(screen)
        if not expires:
            raise Stop("The certificate EAS offers shows no expiry date.")
        end = datetime.datetime.strptime(expires[1], "%d %b %Y").date()
        if (end - today).days >= MIN_DAYS_LEFT:
            return "y", f"reusing the distribution certificate that expires {end}"
        return "n", f"passing over the distribution certificate that expires {end}"
    if "Generate a new Apple Distribution Certificate?" in screen:
        return "y", "making a distribution certificate"
    if "Generate a new Apple Provisioning Profile?" in screen:
        return "y", "making a provisioning profile"
    return None


def run(command: list[str]) -> int:
    pid, terminal = pty.fork()
    if pid == 0:
        try:
            os.execvp(command[0], command)
        except OSError:
            os._exit(127)
    # Wide, so no prompt wraps.
    fcntl.ioctl(terminal, termios.TIOCSWINSZ, struct.pack("HHHH", 60, 240, 0, 0))

    transcript = ""
    screen = ""
    raw = b""
    answers = 0
    problem = None
    last_output = time.monotonic()
    try:
        while True:
            ready, _, _ = select.select([terminal], [], [], SETTLE_SECONDS)
            if ready:
                try:
                    chunk = os.read(terminal, 65536)
                except OSError:  # Linux's end of file on a terminal whose program has exited.
                    break
                if not chunk:
                    break
                last_output = time.monotonic()
                raw += chunk
                screen = ANSI.sub("", raw.decode("utf-8", "ignore")).replace("\r", "\n")
                continue
            reply = answer(screen, datetime.date.today())
            if reply:
                keys, meaning = reply
                answers += 1
                if answers > MAX_ANSWERS:
                    raise Stop("The CLI keeps asking.")
                print(f"iOS signing: {meaning}", flush=True)
                transcript += screen
                raw, screen = b"", ""
                os.write(terminal, keys.encode())
            elif time.monotonic() - last_output > IDLE_SECONDS:
                raise Stop(f"No known prompt and no output for {IDLE_SECONDS:g} seconds.")
    except Stop as stop:
        problem = str(stop)
        os.kill(pid, signal.SIGKILL)
    transcript += screen
    _, status = os.waitpid(pid, 0)
    os.close(terminal)
    code = os.waitstatus_to_exitcode(status)

    if problem is None and code == 0 and DONE in transcript:
        print("iOS signing: the certificate and profiles are ready on EAS.")
        return 0

    print(f"iOS signing failed: {problem or f'the CLI exited with {code}.'}", file=sys.stderr)
    lines = [line.rstrip() for line in transcript.splitlines() if line.strip()]
    # The workflow's log is public: leave out the names of the team's other apps.
    for line in [line for line in lines if "Used by" not in line][-25:]:
        print(f"  {line}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    sys.exit(run(sys.argv[1:]))
