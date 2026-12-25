"""Use the stockroom and the box page in a real browser: python scripts/browser_check.py

Needs playwright (pip install playwright, then playwright install chromium). Makes its own stockroom to try things on.
"""

import re
import socket
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".runtime" / "browser"


def no_overflow(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), page.url


def stock(page, base):
    page.goto(base)
    expect(page.locator("#inventory-body tr")).to_have_count(8)
    assert page.evaluate("document.fonts.check('900 20px Tape')")
    page.screenshot(path=OUT / "stock.png")

    # Check in the last of a delivery.
    page.click("[data-view=transfers]")
    page.click("text=TR-2601 >> xpath=../.. >> [data-transfer]")
    page.click("[data-action=receive]")
    page.fill("[name=good]", "11")
    page.fill("[name=damaged]", "1")
    page.fill("[name=reason]", "Second pallet")
    page.click("#task-form [type=submit]")
    expect(page.locator("#drawer .state")).to_have_text("Done, not all fine")
    page.click("#close-drawer")

    # Someone uses some while we're counting, so our count is out of date.
    page.click("[data-view=inventory]")
    page.click("text=Archive box >> xpath=ancestor::tr >> [data-item]")
    page.click("[data-task=count]")
    page.fill("[name=reason]", "Weekly count")
    other = page.context.new_page()
    other.goto(base)
    other.click("text=Archive box >> xpath=ancestor::tr >> [data-item]")
    other.click("[data-task=issue]")
    other.fill("[name=quantity]", "3")
    other.fill("[name=reason]", "Used on the packing bench")
    other.click("#task-form [type=submit]")
    expect(other.locator("#toast")).to_have_text("Saved.")
    other.close()
    page.click("#task-form [type=submit]")
    expect(page.locator("#form-error")).to_contain_text("What you typed is still here")
    assert page.input_value("[name=reason]") == "Weekly count"
    page.click("#close-drawer")

    page.click("[data-view=journal]")
    page.click("#audit")
    expect(page.locator("#audit-result")).to_contain_text("It all adds up")
    with page.expect_download() as saved:
        page.click("text=Save it all as a CSV")
    assert saved.value.suggested_filename.endswith(".csv")
    page.click("[data-view=inventory]")
    page.click("text=What should I order?")
    page.click("text=Work it out")
    expect(page.locator("#plan-result")).to_contain_text("Order this many")
    page.click("#close-drawer")
    page.set_viewport_size({"width": 390, "height": 844})
    no_overflow(page)


def boxes(page, base):
    page.set_viewport_size({"width": 1300, "height": 1000})
    page.goto(base + "/boxes")
    expect(page.locator("#air")).to_contain_text("63% air")
    assert page.evaluate("document.fonts.check('900 20px Tape')")
    page.screenshot(path=OUT / "boxes.png")
    page.focus("#many")
    page.keyboard.press("ArrowRight")
    expect(page.locator("#rack figure")).to_have_count(6)
    for _ in range(12):
        page.click("#next")
        assert re.search(r"litres of air\.$", page.inner_text("#what"))
    # A worse size of our own, then the computer's back again.
    page.fill("#rack figure:nth-child(1) input >> nth=0", "34")
    page.keyboard.press("Tab")
    expect(page.locator("#say")).to_contain_text("The computer’s:")
    page.click("#back")
    expect(page.locator("#say")).to_have_text("")
    page.fill("#things input >> nth=0", "95")
    page.keyboard.press("Tab")
    expect(page.locator("#fit")).to_contain_text("Too big for anything on the shelf")
    page.click("#prev")
    expect(page.locator("#steps li.now")).to_have_count(1)
    page.fill("#list", "30 20 10 5\n12,5 8 4\nhello\n29 19 9")
    page.click("#find")
    expect(page.locator("#found")).to_contain_text("Left out line 3")
    expect(page.locator("#found tbody tr")).to_have_count(3)
    page.set_viewport_size({"width": 390, "height": 844})
    no_overflow(page)
    page.goto(base + "/trips")
    expect(page.locator("h1").first).to_be_visible()


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        database = str(Path(folder) / "demo.db")
        subprocess.run([sys.executable, ROOT / "scripts/seed_demo.py", "--database", database], check=True)
        server = subprocess.Popen([sys.executable, ROOT / "run.py", "--database", database, "--port", str(port)], stderr=subprocess.DEVNULL)
        base, errors = f"http://127.0.0.1:{port}", []
        try:
            for _ in range(100):
                try:
                    urllib.request.urlopen(base, timeout=1).close()
                    break
                except OSError:
                    server.poll() is None or sys.exit("The server stopped")
            with sync_playwright() as p:
                browser = p.chromium.launch()
                page = browser.new_context(viewport={"width": 1300, "height": 1000}).new_page()
                page.on("pageerror", lambda e: errors.append(str(e)))
                stock(page, base)
                boxes(page, base)
                browser.close()
        finally:
            server.terminate()
            server.wait()
    assert not errors, errors
    print("Everything on both pages works")


if __name__ == "__main__":
    main()
