"""Join the page, its code, the road network and the typeface into one file that opens by double-clicking."""

import base64
import re
from pathlib import Path

HERE = Path(__file__).parent


def build() -> str:
    page = (HERE / "page/index.html").read_text(encoding="utf-8")
    code = [f"const DATA = {(HERE / 'network.json').read_text(encoding='utf-8').strip()};"]
    for name in ("hours.js", "roads.js", "main.js"):
        code.append(re.sub(r"^export ", "", (HERE / "page" / name).read_text(encoding="utf-8"), flags=re.MULTILINE))
    font = base64.b64encode((HERE / "page/overpass.woff2").read_bytes()).decode()
    face = f'@font-face{{font-family:Overpass;src:url(data:font/woff2;base64,{font}) format("woff2");font-weight:100 900}}'
    return page.replace("/*FONT*/", face).replace("/*SCRIPT*/", "\n".join(code))


if __name__ == "__main__":
    (HERE / "index.html").write_text(build(), encoding="utf-8", newline="\n")
