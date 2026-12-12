"""Credential-free tests. No network or GitHub commands may run."""

import contextlib
import datetime as dt
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import Mock, patch
import warnings

spec = importlib.util.spec_from_file_location("rotate", Path(__file__).with_name("rotate-vercel-token.py"))
rotate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rotate)
SECRET = "synthetic-for-tests-only"
PROJECT = "prj_SyntheticOnly"
TEAM = "team_SyntheticOnly"
TODAY = dt.datetime.now(dt.timezone.utc).date()
VALID = ["--expires", (TODAY + dt.timedelta(days=30)).isoformat()]


class Rotation(unittest.TestCase):
    def setUp(self):
        def mock(target, name, **kwargs):
            handle = patch.object(target, name, **kwargs)
            self.addCleanup(handle.stop)
            return handle.start()

        self.link = mock(rotate, "PROJECT")
        self.link.read_text.return_value = json.dumps(dict(projectId=PROJECT, orgId=TEAM, projectName=rotate.NAME))
        self.terminal = mock(rotate.sys, "stdin")
        self.terminal.isatty.return_value = True
        self.hidden = mock(rotate.getpass, "getpass", return_value=SECRET)
        self.connect = mock(rotate.http.client, "HTTPSConnection")
        self.conn = self.connect.return_value
        self.response = self.conn.getresponse.return_value
        self.response.status = 200
        self.expected = dict(name=rotate.NAME, id=PROJECT, accountId=TEAM)
        self.response.read.return_value = json.dumps(self.expected).encode()
        self.run_gh = mock(rotate.subprocess, "run", return_value=Mock(returncode=0))

    def invoke(self, args=VALID, code=1):
        output = io.StringIO()
        with contextlib.redirect_stderr(output), contextlib.redirect_stdout(output):
            result = rotate.main(args)
        self.assertEqual(code, result)
        self.assertNotIn(SECRET, output.getvalue())
        return output.getvalue()

    def test_only_exact_target_and_hidden_pipe(self):
        with patch.dict(rotate.os.environ, {"GH_DEBUG": "api", "GH_HOST": "example.invalid", "VERCEL_TOKEN": SECRET}):
            self.invoke(code=0)
        self.connect.assert_called_once_with("api.vercel.com", timeout=12)
        self.conn.request.assert_called_once_with("GET", f"/v9/projects/{PROJECT}?teamId={TEAM}", headers={
            "Authorization": "Bearer " + SECRET, "Accept": "application/json",
        })
        self.conn.close.assert_called_once()
        self.hidden.assert_called_once()
        self.assertEqual(self.run_gh.call_count, 2)
        secret, expiry = self.run_gh.call_args_list
        repo = ["--repo", "Abdulsalam3302/IRB-Ultimate"]
        self.assertEqual(secret.args[0], ["gh", "secret", "set", "VERCEL_TOKEN", *repo])
        self.assertEqual(secret.kwargs["input"], SECRET.encode())
        self.assertEqual(expiry.args[0], ["gh", "variable", "set", "VERCEL_TOKEN_EXPIRES_AT", "--body", VALID[1], *repo])
        self.assertIsNone(expiry.kwargs["input"])
        for call in (secret, expiry):
            self.assertEqual(call.kwargs["stdout"], subprocess.DEVNULL)
            self.assertEqual(call.kwargs["stderr"], subprocess.DEVNULL)
            self.assertTrue(call.kwargs["check"])
            self.assertNotIn("GH_DEBUG", call.kwargs["env"])
            self.assertNotIn("VERCEL_TOKEN", call.kwargs["env"])
            self.assertEqual(call.kwargs["env"]["GH_HOST"], "github.com")

    def test_rejects_bad_arguments_without_echo(self):
        for args in ([], [SECRET], VALID + [SECRET], ["--token", SECRET], ["--expires", SECRET],
                     ["--expires", "2099-02-29"], ["--expires", "20991201"], ["--expires", TODAY.isoformat()],
                     ["--expires", (TODAY - dt.timedelta(days=1)).isoformat()]):
            self.invoke(args)
        self.hidden.assert_not_called()
        self.connect.assert_not_called()
        self.run_gh.assert_not_called()

    def test_no_pipe_or_visible_prompt(self):
        self.terminal.isatty.return_value = False
        self.invoke()
        self.hidden.assert_not_called()
        self.terminal.isatty.return_value = True
        self.hidden.side_effect = lambda *_: warnings.warn(SECRET, rotate.getpass.GetPassWarning)
        self.invoke()
        self.hidden.side_effect = KeyboardInterrupt()
        self.invoke()
        self.hidden.side_effect = None
        self.hidden.return_value = SECRET + "\nInjected"
        self.invoke()
        self.connect.assert_not_called()
        self.run_gh.assert_not_called()

    def test_bad_local_link_never_prompts(self):
        for key in ("projectId", "orgId", "projectName"):
            data = dict(projectId=PROJECT, orgId=TEAM, projectName=rotate.NAME)
            data[key] += "/other"
            self.link.read_text.return_value = json.dumps(data)
            self.invoke()
        self.hidden.assert_not_called()
        self.connect.assert_not_called()
        self.run_gh.assert_not_called()

    def test_redirect_or_refusal_never_followed(self):
        for status in (301, 302, 307, 308, 401, 403, 429, 500):
            self.conn.request.reset_mock()
            self.response.status = status
            self.invoke()
            self.conn.request.assert_called_once()
        self.response.read.assert_not_called()
        self.run_gh.assert_not_called()

    def test_refuses_mismatched_identity_and_invalid_data(self):
        for key in self.expected:
            self.response.read.return_value = json.dumps({**self.expected, key: SECRET}).encode()
            self.invoke()
        for response in (SECRET.encode(), b"[]", b"{}", b"x" * (rotate.MAX_RESPONSE + 1)):
            self.response.read.return_value = response
            self.invoke()
        self.conn.getresponse.side_effect = OSError(SECRET)
        self.invoke()
        self.run_gh.assert_not_called()

    def test_unconfirmed_secret_does_not_advance_expiry(self):
        self.run_gh.side_effect = subprocess.CalledProcessError(1, SECRET, stderr=SECRET)
        self.assertIn("left unchanged", self.invoke())
        self.run_gh.assert_called_once()

    def test_partial_rotation_reported_without_leaks(self):
        self.run_gh.side_effect = [Mock(returncode=0), subprocess.TimeoutExpired(SECRET, 30)]
        self.assertIn("accepted the token", self.invoke())
        self.assertEqual(self.run_gh.call_count, 2)


if __name__ == "__main__":
    unittest.main()
