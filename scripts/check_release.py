"""Check the FinAnalyst release bundle without editing historical references."""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
SEMVER = r"[0-9]+\.[0-9]+\.[0-9]+"


def check(root):
    version = (root / "VERSION").read_text().strip()
    if not re.fullmatch(SEMVER, version):
        return ["VERSION должен содержать номер X.Y.Z"]
    app = f"FinAnalyst_v{version}.html"
    errors = []
    for path in root.glob("FinAnalyst_v*.html"):
        match = re.fullmatch(rf"FinAnalyst_v({SEMVER})\.html", path.name)
        if match and tuple(map(int, match[1].split("."))) > tuple(map(int, version.split("."))):
            errors.append(f"{path.name} новее VERSION. Проверьте номер выпуска.")

    # A missing marker is also a failure. Review these selectors after layout changes.
    rules = {
        app: [(r"FIN ANALYST v", 3)],
        "index.html": [(r'href="FinAnalyst_v', 2), (r'Версия приложения <b>v', 1),
                       (r'badge-main">v', 1)],
        "README.md": [(r"ygadalov\.github\.io/finanalyst/FinAnalyst_v", 1)],
        "FinAnalyst_Presentation.html": [(r'class="mono">v', 1)],
        "FinAnalyst_UserManual.html": [(r"Руководство пользователя \(v", 1),
                                       (r'class="val">v', 1), (r"версия приложения v", 1)],
        "FinAnalyst_SecurityBrief.html": [(r"FIN ANALYST v", 2), (r"FinAnalyst_v", 2)],
        "docs/reference/FinAnalyst_TechDoc.html": [
            (r"Техническая документация \(v", 1), (r'class="val">v', 1),
            (r"FinAnalyst_v", 2), (r"версия приложения v", 1)],
        "docs/reference/FinAnalyst_Roadmap_v4.0.html": [
            (r'class="val">FIN ANALYST v', 1), (r"<p>FinAnalyst v", 1),
            (r"· FIN ANALYST v", 1)],
        "docs/README.md": [(r"Архитектура приложения v", 1)],
        "tests/check.py": [(r'root / "FinAnalyst_v', 1)],
    }
    for name, markers in rules.items():
        path = root / name
        if not path.is_file():
            errors.append(f"Отсутствует {name}")
            continue
        text = path.read_text(encoding="utf-8")
        for prefix, count in markers:
            suffix = r'\.html' if prefix.endswith('_v') else r'(?![\d.])'
            if prefix.startswith('href='):
                suffix += '"'
            found = re.findall(prefix + f"({SEMVER})" + suffix, text)
            if found != [version] * count:
                errors.append(f"{name}: {prefix} — ожидается {version} × {count}, найдено {found}")
    return errors


if __name__ == "__main__":
    problems = check(ROOT)
    if problems:
        sys.exit("\n".join(problems))
    print("FinAnalyst", (ROOT / "VERSION").read_text().strip(), "— версии и ссылки согласованы")
