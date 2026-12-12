#!/usr/bin/env python3
"""Rotate only this project's GitHub Actions deployment token from a terminal."""

import datetime as dt
import getpass
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import warnings

PROJECT = Path(__file__).resolve().parents[1] / ".vercel" / "project.json"
NAME = "irb-saudi-arabia"
REPO = "Abdulsalam3302/IRB-Ultimate"
MAX_RESPONSE = 1024 * 1024
USAGE = "Run python3 scripts/rotate-vercel-token.py --expires YYYY-MM-DD in a terminal. Enter the token only at the hidden prompt."


def future_expiry(value):
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError
    if dt.date.fromisoformat(value) <= dt.datetime.now(dt.timezone.utc).date():
        raise ValueError
    return value


def linked_project():
    data = json.loads(PROJECT.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("projectName") != NAME:
        raise ValueError
    project, team = data.get("projectId"), data.get("orgId")
    if not re.fullmatch(r"prj_[A-Za-z0-9]{8,96}", project) or not re.fullmatch(r"team_[A-Za-z0-9]{8,96}", team):
        raise ValueError
    return project, team


def prompt():
    if not sys.stdin.isatty():
        raise ValueError
    with warnings.catch_warnings():
        # Never fall back to a visible prompt when echo cannot be disabled.
        warnings.simplefilter("error", getpass.GetPassWarning)
        token = getpass.getpass("Vercel token (hidden) > ")
    if not re.fullmatch(r"[A-Za-z0-9._~-]{16,512}", token):
        raise ValueError
    return token


def verify(token, project, team):
    conn = http.client.HTTPSConnection("api.vercel.com", timeout=12)
    try:
        conn.set_debuglevel(0)
        conn.request("GET", f"/v9/projects/{project}?teamId={team}", headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/json",
        })
        response = conn.getresponse()
        # http.client does not follow redirects. Never forward the credential.
        if response.status != 200:
            raise ValueError
        raw = response.read(MAX_RESPONSE + 1)
        if len(raw) > MAX_RESPONSE:
            raise ValueError
        data = json.loads(raw)
        if not isinstance(data, dict) or (data.get("id"), data.get("accountId"), data.get("name")) != (project, team, NAME):
            raise ValueError
    finally:
        conn.close()


def github(args, secret=None):
    env = {k: v for k, v in os.environ.items() if k not in ("GH_DEBUG", "VERCEL_TOKEN")}
    env.update(GH_HOST="github.com", GH_PROMPT_DISABLED="1", GH_NO_UPDATE_NOTIFIER="1")
    subprocess.run(
        ["gh", *args, "--repo", REPO],
        input=secret.encode("ascii") if secret is not None else None,
        stdin=subprocess.DEVNULL if secret is None else None,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        env=env, timeout=30, check=True,
    )


def main(args):
    if args in (["--help"], ["-h"]):
        print(USAGE)
        return 0
    failure = USAGE
    try:
        # Do not let a CLI parser echo an accidentally supplied credential.
        if len(args) != 2 or args[0] != "--expires":
            raise ValueError
        failure = "Use a valid future UTC expiry date in YYYY-MM-DD format."
        expiry = future_expiry(args[1])
        failure = "The local Vercel project link is missing or invalid. Check .vercel/project.json."
        project, team = linked_project()
        failure = "Token entry cancelled or invalid. Use a terminal with hidden input."
        token = prompt()
        failure = "Vercel could not confirm the expected project and team. No GitHub change was attempted."
        verify(token, project, team)
        future_expiry(expiry)
        failure = "GitHub token update was not confirmed. Expiry was left unchanged. Check gh authentication and retry."
        github(["secret", "set", "VERCEL_TOKEN"], token)
        del token
        failure = "GitHub accepted the token but the expiry update was not confirmed. Retry with the same token and correct expiry before deploying."
        github(["variable", "set", "VERCEL_TOKEN_EXPIRES_AT", "--body", expiry])
    except (Exception, KeyboardInterrupt):
        # Never print provider responses, subprocess output or raw exceptions.
        print(failure, file=sys.stderr)
        return 1
    print("Verified Vercel project access and updated the GitHub Actions secret and rotation date. No deployment was started.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
