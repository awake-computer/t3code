import contextlib
import datetime
import importlib.util
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path

os.environ["AWAKE_SIGNING_IDLE_SECONDS"] = "2"
spec = importlib.util.spec_from_file_location(
    "awake_ios_signing", Path(__file__).with_name("awake-ios-signing.py")
)
signing = importlib.util.module_from_spec(spec)
spec.loader.exec_module(signing)

TODAY = datetime.date(2026, 12, 26)
REUSE = """? Reuse this distribution certificate?
Cert ID: ABC, Serial number: 123, Apple Team: TEAM
    Expires: {expires} 02:33:20 UTC
    📲 Used by: @someone/another-app › (Y/n)"""
SELECT = """? Select the iOS distribution certificate to use for code signing: › - Use arrow-keys.
{first} [Choose another existing certificate] (Recommended)
{second} [Add a new certificate]"""

# Asks one question in a terminal and exits 0 only on the key it wants.
FAKE_CLI = """
import sys, termios, tty
question, want, last = sys.argv[1:4]
tty.setcbreak(0)
print(question, end="", flush=True)
if sys.stdin.read(1) != want: sys.exit(3)
print("\\n" + last)
"""


class AnswerTests(unittest.TestCase):
    def test_reuses_a_certificate_only_with_time_left(self):
        self.assertEqual(signing.answer(REUSE.format(expires="Sun, 26 Dec 2027"), TODAY)[0], "y")
        self.assertEqual(signing.answer(REUSE.format(expires="Fri, 08 Jan 2027"), TODAY)[0], "n")

    def test_stops_when_the_certificate_shows_no_expiry(self):
        with self.assertRaises(signing.Stop):
            signing.answer("? Reuse this distribution certificate? › (Y/n)", TODAY)

    def test_picks_the_new_certificate_only_once_the_pointer_is_on_it(self):
        first = SELECT.format(first="❯", second=" ")
        second = SELECT.format(first=" ", second="❯")
        self.assertEqual(signing.answer(first, TODAY)[0], signing.DOWN)
        self.assertEqual(signing.answer(second, TODAY)[0], "\r")

    def test_reads_only_the_last_prompt_drawn(self):
        answered = REUSE.format(expires="Fri, 08 Jan 2027").replace("? Reuse", "✔ Reuse", 1)
        asked = "? Generate a new Apple Distribution Certificate? › (Y/n)"
        self.assertEqual(signing.answer(f"{answered}\n{asked}", TODAY)[0], "y")
        twice = SELECT.format(first=" ", second="❯") + "\n" + SELECT.format(first="❯", second=" ")
        self.assertEqual(signing.answer(twice, TODAY)[0], signing.DOWN)

    def test_never_revokes_a_certificate(self):
        with self.assertRaises(signing.Stop):
            signing.answer("? Select certificates to revoke. ›", TODAY)

    def test_waits_for_a_question_it_does_not_know(self):
        self.assertIsNone(signing.answer("? Log in to your Apple account? › (Y/n)", TODAY))


class RunTests(unittest.TestCase):
    def run_fake(self, question, want, last):
        with tempfile.TemporaryDirectory() as directory:
            cli = Path(directory) / "cli.py"
            cli.write_text(FAKE_CLI)
            errors = io.StringIO()
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(errors):
                code = signing.run([sys.executable, str(cli), question, want, last])
            return code, errors.getvalue()

    def test_answers_in_a_terminal(self):
        question = "? Generate a new Apple Provisioning Profile? (Y/n)"
        self.assertEqual(self.run_fake(question, "y", signing.DONE)[0], 0)

    def test_fails_without_the_clis_own_success_line(self):
        question = "? Generate a new Apple Provisioning Profile? (Y/n)"
        self.assertEqual(self.run_fake(question, "y", "Something else")[0], 1)

    def test_fails_on_an_unknown_prompt_and_names_no_other_app(self):
        code, errors = self.run_fake("Used by: @someone/other-app\nApple ID: ", "y", signing.DONE)
        self.assertEqual(code, 1)
        self.assertIn("Apple ID:", errors)
        self.assertNotIn("other-app", errors)


if __name__ == "__main__":
    unittest.main()
