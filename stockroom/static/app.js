/* Custody view. Saved requests keep their exact body until a definite response. */
(() => {
  "use strict";
  const $ = (selector) => document.querySelector(selector);
  const escape = (value) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (char) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[char],
    );
  const format = (value) => Number(value).toLocaleString("en-CA");
  const buckets = ["AVAILABLE", "RESERVED", "TRANSIT", "QUARANTINE"];
  const captions = ["Free to use", "Set aside", "On the way", "Damaged"];
  const openStates = new Set(["RESERVED", "IN_TRANSIT", "PARTIAL"]);
  const storageKey = "stockroom.pending.v1";
  let state = null,
    view = "inventory",
    sequence = 0,
    busy = false,
    toastTimer;
  let pending = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(storageKey) || "null");
  } catch {
    /* Storage may be disabled. */
  }
  const drawer = $("#drawer");
  const location = () => $("#location").value;
  const product = (id) => state?.products.find((row) => row.id === Number(id));
  const position = (id, loc, bucket = "AVAILABLE") =>
    state?.positions.find(
      (row) =>
        row.product_id === Number(id) &&
        row.location === loc &&
        row.bucket === bucket,
    ) || { quantity: 0, version: 0 };
  const parcel = (id = 0) =>
    `<svg class="mini-parcel" viewBox="0 0 64 64" aria-hidden="true"><g stroke="#16130f" stroke-width="2" stroke-linejoin="round"><path d="M5 18 31 3 59 19 33 34Z" fill="#e2b980"/><path d="M5 18v28l28 16V34Z" fill="#cc9d5f"/><path d="m33 34 26-15v28L33 62Z" fill="#a87840"/></g><path d="m17 11 27 16.500v10l6-3.600V23.500L23 7.500Z" fill="${["#e2231a", "#2f5bea", "#1c9d63", "#8b45d6"][id % 4]}"/></svg>`;
  const STATES = {
    RESERVED: "Ready to go",
    IN_TRANSIT: "On the way",
    PARTIAL: "Some arrived",
    RECEIVED: "All arrived",
    VARIANCE: "Done, not all fine",
    CANCELLED: "Called off",
  };
  const KINDS = {
    LOCATION: "New place",
    RECEIPT: "Came in",
    ISSUE: "Used or sold",
    RESERVE: "Set aside",
    DISPATCH: "Sent off",
    CANCEL: "Called off",
    RECEIVE: "Checked in",
    SHORTFALL: "Lost on the way",
    COUNT: "Counted",
    QUARANTINE: "Damaged, dealt with",
    OPENING: "Already here",
  };
  const plain = (words, key) =>
    words[key.toUpperCase()] ?? key.toLowerCase().replaceAll("_", " ");
  const stateLabel = (row) =>
    `<span class="state ${escape(row.state.toLowerCase())}">${escape(plain(STATES, row.state))}</span>`;
  function showToast(message) {
    clearTimeout(toastTimer);
    $("#toast").textContent = message;
    $("#toast").hidden = false;
    toastTimer = setTimeout(() => {
      $("#toast").hidden = true;
    }, 5000);
  }
  function savePending(value) {
    pending = value;
    try {
      value
        ? sessionStorage.setItem(storageKey, JSON.stringify(value))
        : sessionStorage.removeItem(storageKey);
    } catch {
      /* The open page still retains the request. */
    }
    $("#pending-banner").hidden = !pending;
  }
  async function read(path) {
    const { response, text } = await window.restTransport.send(path, {
      method: "GET",
    });
    let result;
    try {
      result = JSON.parse(text);
    } catch {
      throw new Error("The answer made no sense. Try again.");
    }
    if (!response.ok)
      throw new Error(result.error || `Request failed (${response.status}).`);
    return result;
  }
  async function refresh() {
    const request = ++sequence;
    $("#refresh").disabled = true;
    try {
      const next = await read("/api/warehouse/state");
      if (request !== sequence) return;
      if (
        !Array.isArray(next.products) ||
        !Array.isArray(next.positions) ||
        !next.workspace_id
      )
        throw new Error("Some of the answer is missing. Try again.");
      const oldLocation = location();
      state = next;
      $("#location").innerHTML = state.locations
        .map(
          (row) =>
            `<option value="${escape(row.code)}">${escape(row.code)}, ${escape(row.name)}</option>`,
        )
        .join("");
      if (state.locations.some((row) => row.code === oldLocation))
        $("#location").value = oldLocation;
      $("#load-error").hidden = true;
      $("#last-loaded").textContent =
        `Up to date at ${new Date().toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" })}`;
      $("#workspace-kind").textContent = state.fictional_fixture
        ? "This is made-up stock, to try things out on."
        : "";
      $("#audit-result").replaceChildren();
      render();
    } catch (error) {
      if (request !== sequence) return;
      $("#load-error").textContent =
        `${error.message} ${state ? "What you see is from before." : "Is it still running?"}`;
      $("#load-error").hidden = false;
    } finally {
      if (request === sequence) $("#refresh").disabled = false;
    }
  }
  function render() {
    if (!state) return;
    const query = $("#item-search").value.toLowerCase();
    const items = state.products
      .filter((item) =>
        `${item.name} ${item.sku}`.toLowerCase().includes(query),
      )
      .filter(
        (item) =>
          !$("#attention-only").checked ||
          position(item.id, location()).quantity <= item.reorder_point ||
          position(item.id, location(), "QUARANTINE").quantity > 0,
      );
    $("#inventory-body").innerHTML =
      items
        .map((item) => {
          const amounts = buckets.map(
            (bucket) => position(item.id, location(), bucket).quantity,
          );
          return `<tr><td><div class="item-cell">${parcel(item.id)}<div><div class="item-name">${escape(item.name)}</div><div class="sku">${escape(item.sku)}</div></div></div></td><td data-name="${captions[0]}"><span class="stock-number ${amounts[0] <= item.reorder_point ? "low" : ""}">${format(amounts[0])}</span></td>${amounts
            .slice(1)
            .map(
              (amount, index) =>
                `<td data-name="${captions[index + 1]}"><span class="small-number ${!amount ? "zero" : index === 2 ? "quarantine-number" : ""}">${format(amount)}</span></td>`,
            )
            .join(
              "",
            )}<td><button class="row-action" data-item="${item.id}" aria-label="Open ${escape(item.name)}">Open</button></td></tr>`;
        })
        .join("") ||
      '<tr><td colspan="6"><div class="empty"><strong>Nothing here</strong>Add an item, or look for something else.</div></td></tr>';
    $("#item-count").textContent =
      `${items.length} of ${state.products.length} items`;
    $("#open-count").textContent = state.open_transfer_count;
    const transferQuery = $("#transfer-search").value.toLowerCase();
    const status = $("#transfer-status").value;
    const transfers = state.transfers
      .filter((row) =>
        `${row.reference} ${product(row.product_id)?.name} ${product(row.product_id)?.sku}`
          .toLowerCase()
          .includes(transferQuery),
      )
      .filter(
        (row) =>
          status === "all" ||
          (status === "open"
            ? openStates.has(row.state)
            : row.damaged > 0 || row.lost > 0),
      );
    $("#transfer-list").innerHTML =
      transfers
        .map(
          (row) =>
            `<article class="transfer-row"><div><div class="transfer-reference">${escape(row.reference)}</div><h3>${escape(product(row.product_id)?.name)}</h3></div><div class="route"><span>${escape(row.source)}</span><span class="route-track" aria-hidden="true"></span><span>${escape(row.destination)}</span></div><div class="transfer-state">${stateLabel(row)}<div class="transfer-amount">${row.good + row.damaged} of ${format(row.quantity)} arrived${row.lost ? `, ${row.lost} lost` : ""}</div></div><button class="row-action" data-transfer="${row.id}" aria-label="Open ${escape(row.reference)}">Open</button></article>`,
        )
        .join("") ||
      '<div class="empty"><strong>Nothing here</strong>Press Move something to start.</div>';
    $("#transfer-count").textContent = `${transfers.length} shown`;
    $("#transfer-note").textContent =
      state.transfer_count > state.transfers.length
        ? `These are the newest ${state.transfers.length} of ${state.transfer_count}.`
        : "";
    $("#journal-count").textContent =
      state.operation_count > state.journal.length
        ? `The newest ${state.journal.length} of ${state.operation_count}`
        : `${state.operation_count} things so far`;
    $("#journal-list").innerHTML =
      state.journal
        .map(
          (row) =>
            `<article class="journal-row"><div class="journal-id">#${String(row.id).padStart(4, "0")}</div><div class="journal-kind">${escape(plain(KINDS, row.kind))}</div><div><p>${escape(row.reference)}</p><small>${escape(row.reason)}</small></div><div><p>${escape(row.actor)}</p><time datetime="${escape(row.created_at)}">${escape(new Date(row.created_at).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" }))}</time></div></article>`,
        )
        .join("") || '<div class="empty">Nothing has happened yet.</div>';
  }
  function setView(next) {
    view = next;
    document.querySelectorAll(".nav").forEach((node) => {
      node.classList.toggle("active", node.dataset.view === view);
      node.dataset.view === view
        ? node.setAttribute("aria-current", "page")
        : node.removeAttribute("aria-current");
    });
    ["inventory", "transfers", "journal"].forEach((name) => {
      $(`#${name}-view`).hidden = name !== view;
    });
    const titles = {
      inventory: "What’s here",
      transfers: "On the move",
      journal: "What happened",
    };
    $("#page-title").textContent = titles[view];
    $("#view-description").textContent = {
      inventory: "What you have, place by place",
      transfers: "Between your own places",
      journal: "Every change, newest first",
    }[view];
  }
  function openDrawer(kicker, content) {
    $("#drawer-kicker").textContent = kicker;
    $("#drawer-content").innerHTML = content;
    if (!drawer.open) drawer.showModal();
    drawer.scrollTop = 0;
    const target = $(
      "#drawer-content input:not([type=hidden]), #drawer-content select, #drawer-content button",
    );
    target?.focus({ preventScroll: true });
  }
  function title(text, subtitle = "") {
    return `<h2 id="drawer-title">${escape(text)}</h2>${subtitle ? `<p class="drawer-subtitle">${escape(subtitle)}</p>` : ""}`;
  }
  function itemDrawer(id) {
    const item = product(id);
    if (!item) return;
    const quantities = buckets.map(
      (bucket) => position(id, location(), bucket).quantity,
    );
    openDrawer(
      "At " + location(),
      `${title(item.name, item.sku)}<div class="item-drawing">${parcel(item.id)}</div><dl class="drawer-stock">${captions.map((label, index) => `<div><dt>${label}</dt><dd>${format(quantities[index])}</dd></div>`).join("")}</dl><div class="drawer-buttons"><button class="primary" data-task="reserve" data-product="${id}">Move some</button><button class="quiet" data-task="receipt" data-product="${id}">Some came in</button><button class="quiet" data-task="issue" data-product="${id}">Some went out</button><button class="quiet" data-task="count" data-product="${id}">Count them</button><button class="quiet" data-task="quarantine" data-product="${id}">Deal with damaged</button></div><p class="drawer-note">Order more at ${format(item.reorder_point)}. Free to use leaves out anything set aside, on the way or damaged.</p><button class="text-button" data-task="metadata" data-product="${id}">Change the name or when to order</button>`,
    );
  }
  function transferDrawer(row) {
    const item = product(row.product_id);
    const remaining = row.quantity - row.good - row.damaged - row.lost;
    const completed = ["RECEIVED", "VARIANCE"].includes(row.state);
    let actions = "";
    if (row.state === "RESERVED")
      actions = `<button class="primary" data-action="dispatch">Send off ${format(row.quantity)}</button><button class="quiet" data-action="cancel">Call it off</button>`;
    if (["IN_TRANSIT", "PARTIAL"].includes(row.state))
      actions =
        '<button class="primary" data-action="receive">Check them in</button><button class="quiet danger" data-action="shortfall">The rest are lost</button>';
    openDrawer(
      row.reference,
      `${title(item?.name || "Transfer", "")}${stateLabel(row)}<div class="transfer-sheet"><div class="route"><span>${escape(row.source)}</span><span class="route-track" aria-hidden="true"></span><span>${escape(row.destination)}</span></div><p>${format(row.quantity)} of ${escape(item?.sku)}</p></div><ol class="progress-steps"><li class="done">Set aside</li><li class="${row.state !== "RESERVED" && row.state !== "CANCELLED" ? "done" : ""}">Sent off</li><li class="${row.good + row.damaged ? "done" : ""}">Arriving</li><li class="${completed ? "done" : ""}">${row.state === "CANCELLED" ? "Called off" : "All accounted for"}</li></ol><div class="receipt-line"><span>Arrived fine</span><strong>${format(row.good)}</strong></div><div class="receipt-line"><span>Arrived damaged</span><strong>${format(row.damaged)}</strong></div><div class="receipt-line"><span>Lost</span><strong>${format(row.lost)}</strong></div><div class="receipt-line"><span>${row.state === "RESERVED" ? "Waiting to go" : row.state === "CANCELLED" ? "Put back" : "Still on the way"}</span><strong>${format(row.state === "CANCELLED" ? row.quantity : remaining)}</strong></div><div class="drawer-buttons">${actions}</div><p class="drawer-note">You can check them in a few at a time. Damaged ones are kept apart until you decide what to do with them.</p>`,
    );
    $("#drawer-content")
      .querySelectorAll("[data-action]")
      .forEach((button) =>
        button.addEventListener("click", () =>
          task(button.dataset.action, row.product_id, row),
        ),
      );
  }
  const input = (name, label, value = "", options = "") =>
    `<label>${label}<input name="${name}" value="${escape(value)}" ${options} required></label>`;
  const numeric = (name, label, value = 1, low = 0) =>
    input(
      name,
      label,
      value,
      `type="number" min="${low}" max="1000000" step="1"`,
    );
  const locationSelect = (name, label, selected) =>
    `<label>${label}<select name="${name}">${state.locations.map((row) => `<option value="${escape(row.code)}" ${row.code === selected ? "selected" : ""}>${escape(row.code)}, ${escape(row.name)}</option>`).join("")}</select></label>`;
  const productSelect = (id) =>
    `<label>Item<select name="product_id">${state.products.map((item) => `<option value="${item.id}" ${item.id === Number(id) ? "selected" : ""}>${escape(item.name)}, ${escape(item.sku)}</option>`).join("")}</select></label>`;
  function task(action, id, transfer = null) {
    if (pending) {
      pendingDrawer();
      return;
    }
    if (!state) {
      showToast("Still loading.");
      return;
    }
    const item = product(id);
    const names = {
      product: "New item",
      location: "New place",
      receipt: "Some came in",
      issue: "Some went out",
      reserve: "Move something",
      count: "Count them",
      quarantine: "Deal with damaged",
      dispatch: "Send off",
      cancel: "Call it off",
      receive: "Check them in",
      shortfall: "The rest are lost",
      metadata: "Change it",
    };
    let fields = "",
      note = "",
      expected = null;
    if (action === "product")
      fields =
        input("sku", "Code", "", 'maxlength="40"') +
        input("name", "Name", "", 'maxlength="200"') +
        numeric("reorder_point", "Order more at", 10);
    else if (action === "metadata") {
      expected = item.version;
      fields =
        input("name", "Name", item.name, 'maxlength="200"') +
        numeric("reorder_point", "Order more at", item.reorder_point);
    } else if (action === "location")
      fields =
        input(
          "code",
          "Short code, in capitals",
          "",
          'pattern="[A-Z][A-Z0-9-]{0,15}" maxlength="16" placeholder="EAST"',
        ) + input("name", "Name", "", 'maxlength="80"');
    else if (transfer) {
      expected = transfer.version;
      const remaining =
        transfer.quantity - transfer.good - transfer.damaged - transfer.lost;
      note = `From ${transfer.source} to ${transfer.destination}.`;
      if (action === "receive") {
        fields = `<div class="form-row">${numeric("good", "Fine", remaining)}${numeric("damaged", "Damaged", 0)}</div>`;
        note += ` ${remaining} still on the way.`;
      }
      if (action === "shortfall")
        note += ` This writes off the ${remaining} still on the way. Check in any that did arrive first.`;
      if (action === "dispatch") note += ` ${transfer.quantity} leaving now.`;
      if (action === "cancel")
        note += ` ${transfer.quantity} go back to being free to use.`;
    } else {
      if (!state.products.length) {
        task("product");
        return;
      }
      if (action === "count") {
        expected = position(id, location()).version;
        fields =
          `<p class="drawer-note">${escape(item.name)} at ${escape(location())}. There should be ${format(position(id, location()).quantity)}.</p>` +
          numeric(
            "observed",
            "How many are there?",
            position(id, location()).quantity,
          );
        note =
          "Leave out anything set aside or damaged. If the stock changes while you count, you’ll be asked to count again.";
      } else {
        fields = productSelect(id || state.products[0].id);
        if (action === "reserve")
          fields += `<div class="form-row">${locationSelect("source", "From", location())}${locationSelect("destination", "To", state.locations.find((row) => row.code !== location())?.code)}</div>`;
        else fields += locationSelect("location", "Where", location());
        fields += numeric("quantity", "How many", 1, 1);
        if (action === "quarantine")
          fields +=
            '<label>What to do<select name="disposition"><option value="RELEASE">They’re fine, put them back</option><option value="DISCARD">Throw them away</option></select></label>';
      }
    }
    const reference = transfer
      ? `${transfer.reference}-${action.toUpperCase()}-${transfer.version}`
      : `${action.toUpperCase().slice(0, 3)}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const meta = ["product", "metadata"].includes(action)
      ? ""
      : `<div class="form-meta">${input("reference", action === "reserve" ? "Number for this move" : "Number for this", reference, 'maxlength="80"')}</div>${input("actor", "Who’s doing it", "Me", 'maxlength="80"')}<label>Why<textarea name="reason" required maxlength="500" placeholder="Weekly delivery"></textarea></label>`;
    openDrawer(
      transfer ? transfer.reference : location(),
      `${title(names[action], item && !transfer ? item.sku : "")}${note ? `<p class="drawer-note">${escape(note)}</p>` : ""}<form class="task-form" id="task-form"><fieldset>${fields}${meta}</fieldset><p class="form-error" id="form-error" role="alert"></p><button class="primary" type="submit">${escape(names[action])}</button></form>`,
    );
    const openedLocation = location();
    $("#task-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const body = Object.fromEntries(new FormData(form));
      for (const name of [
        "product_id",
        "quantity",
        "good",
        "damaged",
        "observed",
        "reorder_point",
      ])
        if (name in body) body[name] = Number(body[name]);
      if (expected !== null) body.expected_version = expected;
      if (action === "count")
        Object.assign(body, {
          product_id: Number(id),
          location: openedLocation,
        });
      let path;
      if (action === "product") path = "/api/products";
      else if (action === "metadata") path = `/api/products/${id}/details`;
      else {
        body.request_key = crypto.randomUUID();
        path = transfer
          ? `/api/warehouse/transfers/${transfer.id}/${action}`
          : `/api/warehouse/${action}`;
      }
      submit(
        { path, body, workspace: state.workspace_id, label: names[action] },
        form,
      );
    });
  }
  async function submit(request, form = null) {
    if (busy) return;
    if (state?.workspace_id !== request.workspace) {
      $("#form-error").textContent =
        "This is a different stockroom now, so that can’t be sent again here.";
      return;
    }
    busy = true;
    savePending(request);
    form?.querySelectorAll("input,select,textarea,button").forEach((node) => {
      node.disabled = true;
    });
    try {
      const { response, text } = await window.restTransport.send(request.path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Stockroom-Client": "browser",
          "X-Workspace-ID": request.workspace,
        },
        body: JSON.stringify(request.body),
      });
      let result;
      try {
        result = JSON.parse(text);
      } catch {
        throw new Error("The answer got cut off. It may have saved.");
      }
      if (!response.ok) {
        if (response.status < 500) savePending(null);
        throw new Error(result.error || `Request failed (${response.status}).`);
      }
      savePending(null);
      drawer.close();
      showToast(
        result.replayed
          ? "It had saved the first time. Nothing was counted twice."
          : "Saved.",
      );
      await refresh();
      if (result.transfer) {
        const current = await read(
          `/api/warehouse/transfer?reference=${encodeURIComponent(result.transfer.reference)}`,
        );
        transferDrawer(current);
      }
    } catch (error) {
      if (pending) pendingDrawer(error.message);
      else if ($("#form-error"))
        $("#form-error").textContent =
          `${error.message} What you typed is still here. Close this and open it again to see the latest numbers.`;
    } finally {
      busy = false;
      if (!pending)
        form
          ?.querySelectorAll("input,select,textarea,button")
          .forEach((node) => {
            node.disabled = false;
          });
      $("#retry-pending")?.removeAttribute("disabled");
    }
  }
  function pendingDrawer(message = "") {
    if (!pending) return;
    const retryable =
      Boolean(pending.body?.request_key) || pending.path?.endsWith("/details");
    openDrawer(
      "No answer yet",
      `${title("Did it save?", pending.label)}<p class="drawer-note">${retryable ? "Trying again is safe. If it already saved, it won’t be counted twice." : "Check whether the new item is in the list before you add it again."}</p><pre class="request-summary">${escape(JSON.stringify(pending.body, null, 2))}</pre><p id="form-error" class="form-error" role="alert">${escape(message)}</p><div class="drawer-buttons">${retryable ? '<button id="retry-pending" class="primary">Try again</button>' : ""}<button id="forget-pending" class="quiet">Forget it</button></div><p class="drawer-note">Forgetting it doesn’t undo it if it did save. Look in What happened to be sure.</p>`,
    );
    $("#retry-pending")?.addEventListener("click", () => {
      $("#retry-pending").disabled = true;
      submit(pending);
    });
    $("#forget-pending").addEventListener("click", () => {
      if (busy) return;
      savePending(null);
      drawer.close();
      refresh();
    });
  }
  document.addEventListener("click", (event) => {
    const nav = event.target.closest("[data-view]");
    if (nav) setView(nav.dataset.view);
    const item = event.target.closest("[data-item]");
    if (item) itemDrawer(Number(item.dataset.item));
    const transfer = event.target.closest("[data-transfer]");
    if (transfer)
      transferDrawer(
        state.transfers.find(
          (row) => row.id === Number(transfer.dataset.transfer),
        ),
      );
    const action = event.target.closest("[data-task]");
    if (action) task(action.dataset.task, Number(action.dataset.product));
  });
  $("#location").addEventListener("change", render);
  ["item-search", "transfer-search"].forEach((id) =>
    $(`#${id}`).addEventListener("input", render),
  );
  ["attention-only", "transfer-status"].forEach((id) =>
    $(`#${id}`).addEventListener("change", render),
  );
  $("#refresh").addEventListener("click", refresh);
  $("#add-product").addEventListener("click", () => task("product"));
  $("#add-location").addEventListener("click", () => task("location"));
  $("#new-transfer").addEventListener("click", () => task("reserve"));
  $("#close-drawer").addEventListener("click", () => {
    if (!busy) drawer.close();
  });
  drawer.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });
  $("#review-pending").addEventListener("click", () => pendingDrawer());
  $("#find-reference").addEventListener("submit", async (event) => {
    event.preventDefault();
    const reference = new FormData(event.currentTarget).get("reference");
    try {
      const row = await read(
        `/api/warehouse/transfer?reference=${encodeURIComponent(reference)}`,
      );
      $("#reference-error").textContent = "";
      transferDrawer(row);
    } catch (error) {
      $("#reference-error").textContent = error.message;
    }
  });
  $("#audit").addEventListener("click", async () => {
    $("#audit").disabled = true;
    try {
      const result = await read("/api/warehouse/audit");
      $("#audit-result").className = result.passed
        ? "audit-pass"
        : "audit-fail";
      $("#audit-result").textContent = result.passed
        ? `It all adds up. ${result.postings_checked} changes were added together again and match all ${result.positions_checked} numbers in the stockroom.`
        : `It doesn’t add up. Look into this before changing anything: ${JSON.stringify(result.errors)}`;
    } catch (error) {
      $("#audit-result").className = "audit-fail";
      $("#audit-result").textContent = error.message;
    } finally {
      $("#audit").disabled = false;
    }
  });
  const planner = document.createElement("button");
  planner.className = "quiet";
  planner.textContent = "What should I order?";
  $("#inventory-view").append(planner);
  planner.addEventListener("click", () => {
    openDrawer(
      "All places together",
      `${title("What to order")}<p class="drawer-note">Going by how much went out in the last 30 days. Only what’s free to use counts as being there.</p><form id="plan-form" class="task-form"><div class="form-row">${input("lead_days", "Days until a delivery", 7, 'type="number" min="1" max="365" step="1"')}${input("safety_days", "Spare days, to be safe", 7, 'type="number" min="0" max="365" step="1"')}</div><button class="primary">Work it out</button></form><div id="plan-result"></div>`,
    );
    const output = $("#plan-result");
    let planSequence = 0;
    $("#plan-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const request = ++planSequence;
      const form = event.currentTarget;
      const body = Object.fromEntries(
        [...new FormData(form)].map(([key, value]) => [key, Number(value)]),
      );
      const button = form.querySelector("button");
      button.disabled = true;
      try {
        const { response, text } = await window.restTransport.send(
          "/api/extensions/stock-plan",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Stockroom-Client": "browser",
            },
            body: JSON.stringify(body),
          },
        );
        const result = JSON.parse(text);
        if (!response.ok) throw new Error(result.error || "That didn’t work.");
        if (!output.isConnected || request !== planSequence) return;
        output.innerHTML = `<h3 class="minor-title">Order this many</h3>${result.items.map((item) => `<div class="receipt-line"><span>${escape(item.name)}<small class="sku">${item.available_stock} here, aim for ${item.target}</small></span><strong>${format(item.order_quantity)}</strong></div>`).join("")}<p class="table-note">${escape(result.note)}</p><button id="export-plan" class="quiet">Save as a CSV</button>`;
        $("#export-plan").addEventListener("click", () => {
          const url = URL.createObjectURL(
            new Blob([result.csv], { type: "text/csv;charset=utf-8" }),
          );
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = "replenishment.csv";
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        });
      } catch (error) {
        if (output.isConnected && request === planSequence)
          output.textContent = error.message;
      } finally {
        if (request === planSequence) button.disabled = false;
      }
    });
  });
  savePending(pending);
  refresh();
})();
