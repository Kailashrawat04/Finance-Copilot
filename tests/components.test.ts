import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { JSDOM } from "jsdom";
import {
  Directory,
  BankMark,
} from "../artifacts/finance-copilot/src/components/finance";
import { banks } from "../lib/finance/src/common";
const doc = new JSDOM("<!doctype html><html><body></body></html>");
Object.assign(globalThis, {
  window: doc.window,
  document: doc.window.document,
  HTMLElement: doc.window.HTMLElement,
});
const { render, fireEvent, cleanup } = await import("@testing-library/react");
test("Bank selection, filtered results, reset and keyboard accessible controls", async () => {
  let chosen = "";
  const ui = render(
    createElement(Directory, {
      choose: (b) => {
        chosen = b.id;
      },
    }),
  );
  const input = ui.getByRole("searchbox", { name: "Search banks" });
  fireEvent.change(input, { target: { value: "hDfC" } });
  const button = ui.getByRole("button", { name: /HDFC Bank/ });
  assert.equal(button.tabIndex, 0);
  fireEvent.click(button);
  assert.equal(chosen, "hdfc");
  fireEvent.change(input, { target: { value: "unlisted" } });
  assert(await ui.findByText("No matching banks"));
  fireEvent.click(ui.getByText("Clear filters"));
  assert.equal(ui.getAllByRole("button").length, 20);
  cleanup();
});
test("A missing or failed logo uses its own initials", () => {
  const ui = render(createElement(BankMark, { item: banks[0] }));
  fireEvent.error(ui.container.querySelector("img")!);
  assert.equal(ui.container.textContent, "SBI");
  cleanup();
  const other = banks.find((b) => !b.logo)!;
  const plain = render(createElement(BankMark, { item: other }));
  assert.equal(plain.container.textContent, other.initials);
  cleanup();
});
