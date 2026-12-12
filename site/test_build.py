"""Offline regression checks for the static Pages bundle."""
import base64
import hashlib
import json
import re
import unittest
from unittest.mock import patch

import build


class SiteBuildTests(unittest.TestCase):
    def test_template_rejects_missing_or_duplicate_data(self):
        for template in ("const snapshot=[];", "/*SNAPSHOT*//*SNAPSHOT*/"):
            with self.subTest(template=template), self.assertRaises(ValueError):
                build.render_template(template, {"SNAPSHOT": ("snapshot", [])})

    def test_inserted_data_is_literal(self):
        value = "A < B & C /*NEXT*/"
        result = build.render_template("/*DATA*//*NEXT*/", {
            "DATA": ("data", value),
            "NEXT": ("next", 1),
        })
        self.assertNotIn("<", result)
        self.assertEqual(json.loads(result.split("=", 1)[1].split(";")[0]), value)

    def test_real_template_embeds_current_data_and_authorizes_scripts(self):
        tpl = (build.HERE / "template.html").read_text(encoding="utf-8")
        data = {"SNAPSHOT": ("snapshot", [["2026-12-10", "공고"]]),
                "SNAPSHOT_AT": ("SNAPSHOT_AT", "2026-12-12T12:00:00+09:00"),
                "COLLEGES": ("COLLEGES", build.colleges()),
                "ORIGIN_RULES": ("ORIGIN_RULES", {"version": "test"})}
        html = build.protect_scripts(build.inject_plus(build.render_template(tpl, data)))
        for var, expected in data.values():
            matches = re.findall(rf"^const {var}=(.*);$", html, re.M)
            self.assertEqual([json.loads(m) for m in matches], [expected])
        scripts = re.findall(r"<script>(.*?)</script>", html, re.S)
        self.assertGreater(len(scripts), 1)
        for js in scripts:
            digest = base64.b64encode(hashlib.sha256(js.encode()).digest()).decode()
            self.assertIn(f"'sha256-{digest}'", html.split("</head>")[0])
        self.assertNotRegex(html, r' on(?:error|load|click)="')

    def test_offline_never_fetches_when_snapshot_missing(self):
        with patch.object(build.sys, "argv", ["build.py", "--offline"]), \
             patch.object(build.Path, "exists", return_value=False), \
             patch.object(build, "fetch_rows") as fetch:
            with self.assertRaises(SystemExit):
                build.main()
            fetch.assert_not_called()


if __name__ == "__main__":
    unittest.main()
