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
  const captions = ["Available", "Reserved", "In transit", "Quarantine"];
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
    `<svg class="mini-parcel variant-${id % 4}" viewBox="0 0 64 64" aria-hidden="true"><path d="M5 18 31 3 59 19 33 34Z" fill="currentColor"/><path d="M5 18v30l28 16V34Z" fill="currentColor"/><path d="m33 34 26-15v30L33 64Z" fill="currentColor"/><path d="m33 34 26-15v30L33 64Z" fill="#000" opacity=".14"/><path d="M5 18 31 3 59 19 33 34Z" fill="#fff" opacity=".25"/><path d="m17 11 27 16v12l6-4V23L24 7Z" fill="#f9ecd4"/><path d="m12 36 10 6m-10-1 7 4" stroke="#20221d" opacity=".45"/></svg>`;
  const stateLabel = (row) =>
    `<span class="state ${row.state.toLowerCase()}">${escape(row.state.replaceAll("_", " "))}</span>`;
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
      throw new Error("The server returned an unreadable response.");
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
        throw new Error("The saved workspace response is incomplete.");
      const oldLocation = location();
      state = next;
      $("#location").innerHTML = state.locations
        .map(
          (row) =>
            `<option value="${escape(row.code)}">${escape(row.code)} · ${escape(row.name)}</option>`,
        )
        .join("");
      if (state.locations.some((row) => row.code === oldLocation))
        $("#location").value = oldLocation;
      $("#load-error").hidden = true;
      $("#last-loaded").textContent =
        `Read at ${new Date().toLocaleTimeString("en-CA", { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · ${state.operation_count} saved operations`;
      $("#workspace-kind").textContent = state.fictional_fixture
        ? "FICTIONAL DEMO DATA"
        : "LOCAL WORKSPACE";
      $("#audit-result").replaceChildren();
      render();
    } catch (error) {
      if (request !== sequence) return;
      $("#load-error").textContent =
        `${error.message} ${state ? "The table still shows the previous saved snapshot." : "Start the local server and refresh."}`;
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
          return `<tr><td><div class="item-cell">${parcel(item.id)}<div><div class="item-name">${escape(item.name)}</div><div class="sku">${escape(item.sku)}</div></div></div></td><td><span class="stock-number ${amounts[0] <= item.reorder_point ? "low" : ""}">${format(amounts[0])}</span></td>${amounts
            .slice(1)
            .map(
              (amount, index) =>
                `<td><span class="small-number ${!amount ? "zero" : index === 2 ? "quarantine-number" : ""}">${format(amount)}</span></td>`,
            )
            .join(
              "",
            )}<td><button class="row-action" data-item="${item.id}" aria-label="Open ${escape(item.name)}">Open item</button></td></tr>`;
        })
        .join("") ||
      '<tr><td colspan="6"><div class="empty"><strong>No matching items</strong>Create an item, or adjust the current filters.</div></td></tr>';
    $("#item-count").textContent =
      `${items.length} / ${state.products.length} items`;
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
            `<article class="transfer-row"><div><div class="transfer-reference">${escape(row.reference)}</div><h3>${escape(product(row.product_id)?.name)}</h3></div><div class="route"><span>${escape(row.source)}</span><span class="route-track" aria-hidden="true"></span><span>${escape(row.destination)}</span></div><div class="transfer-state">${stateLabel(row)}<div class="transfer-amount">${row.good + row.damaged} of ${format(row.quantity)} received${row.lost ? ` · ${row.lost} lost` : ""}</div></div><button class="row-action" data-transfer="${row.id}" aria-label="Review transfer ${escape(row.reference)}">Review transfer</button></article>`,
        )
        .join("") ||
      '<div class="empty"><strong>No matching transfers</strong>Reserve available stock to start a transfer.</div>';
    $("#transfer-count").textContent = `${transfers.length} shown`;
    $("#transfer-note").textContent =
      `Showing the latest ${state.transfers.length} of ${state.transfer_count} saved transfers. Use an exact reference below to open older transfers.`;
    $("#journal-count").textContent =
      `Latest ${state.journal.length} of ${state.operation_count} saved operations`;
    $("#journal-list").innerHTML =
      state.journal
        .map(
          (row) =>
            `<article class="journal-row"><div class="journal-id">#${String(row.id).padStart(4, "0")}</div><div class="journal-kind">${escape(row.kind)}</div><div><p>${escape(row.reference)}</p><small>${escape(row.reason)}</small></div><div><p>${escape(row.actor)}</p><time datetime="${escape(row.created_at)}">${escape(row.created_at.replace("T", " ").replace("Z", " UTC"))}</time></div></article>`,
        )
        .join("") || '<div class="empty">No operations have been saved.</div>';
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
      inventory: "Inventory",
      transfers: "Transfers",
      journal: "Journal",
    };
    $("#page-title").innerHTML = `${titles[view]}<span>.</span>`;
    $("#view-description").textContent = {
      inventory: "Available stock by location",
      transfers: "Dispatch & delivery",
      journal: "Every change, in order",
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
      "ITEM / " + location(),
      `${title(item.name, item.sku)}<div class="item-drawing">${parcel(item.id)}</div><dl class="drawer-stock">${captions.map((label, index) => `<div><dt>${label}</dt><dd>${format(quantities[index])}</dd></div>`).join("")}</dl><div class="drawer-buttons"><button class="primary" data-task="reserve" data-product="${id}">Create transfer</button><button class="quiet" data-task="receipt" data-product="${id}">Receive stock</button><button class="quiet" data-task="issue" data-product="${id}">Issue stock</button><button class="quiet" data-task="count" data-product="${id}">Count available bin</button><button class="quiet" data-task="quarantine" data-product="${id}">Resolve quarantine</button></div><p class="drawer-note">Reorder point: ${format(item.reorder_point)} units. Available quantities exclude reservations, stock in transit and damaged deliveries.</p><button class="text-button" data-task="metadata" data-product="${id}">Edit item details</button>`,
    );
  }
  function transferDrawer(row) {
    const item = product(row.product_id);
    const remaining = row.quantity - row.good - row.damaged - row.lost;
    const completed = ["RECEIVED", "VARIANCE"].includes(row.state);
    let actions = "";
    if (row.state === "RESERVED")
      actions = `<button class="primary" data-action="dispatch">Dispatch ${format(row.quantity)} units</button><button class="quiet" data-action="cancel">Cancel reservation</button>`;
    if (["IN_TRANSIT", "PARTIAL"].includes(row.state))
      actions =
        '<button class="primary" data-action="receive">Record delivery</button><button class="quiet danger" data-action="shortfall">Resolve missing units</button>';
    openDrawer(
      "TRANSFER / " + row.reference,
      `${title(item?.name || "Transfer", `${row.reference} · revision ${row.version}`)}${stateLabel(row)}<div class="transfer-sheet"><div class="route"><span>${escape(row.source)}</span><span class="route-track" aria-hidden="true"></span><span>${escape(row.destination)}</span></div><p>${format(row.quantity)} units · ${escape(item?.sku)}</p></div><ol class="progress-steps"><li class="done">Reserved</li><li class="${row.state !== "RESERVED" && row.state !== "CANCELLED" ? "done" : ""}">Dispatched</li><li class="${row.good + row.damaged ? "done" : ""}">Delivery</li><li class="${completed ? "done" : ""}">${row.state === "CANCELLED" ? "Cancelled" : "Reconciled"}</li></ol><div class="receipt-line"><span>Received · available</span><strong>${format(row.good)}</strong></div><div class="receipt-line"><span>Received · quarantined</span><strong>${format(row.damaged)}</strong></div><div class="receipt-line"><span>Confirmed missing</span><strong>${format(row.lost)}</strong></div><div class="receipt-line"><span>${row.state === "RESERVED" ? "Awaiting dispatch" : row.state === "CANCELLED" ? "Reservation released" : "Awaiting receipt"}</span><strong>${format(row.state === "CANCELLED" ? row.quantity : remaining)}</strong></div><div class="drawer-buttons">${actions}</div><p class="drawer-note">A delivery can be recorded in parts. Damaged units enter quarantine; a shortfall closes the remaining in-transit balance with a recorded loss.</p>`,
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
    `<label>${label}<select name="${name}">${state.locations.map((row) => `<option value="${escape(row.code)}" ${row.code === selected ? "selected" : ""}>${escape(row.code)} · ${escape(row.name)}</option>`).join("")}</select></label>`;
  const productSelect = (id) =>
    `<label>Item<select name="product_id">${state.products.map((item) => `<option value="${item.id}" ${item.id === Number(id) ? "selected" : ""}>${escape(item.sku)} · ${escape(item.name)}</option>`).join("")}</select></label>`;
  function task(action, id, transfer = null) {
    if (pending) {
      pendingDrawer();
      return;
    }
    if (!state) {
      showToast("Load the workspace first.");
      return;
    }
    const item = product(id);
    const names = {
      product: "New item",
      location: "Add location",
      receipt: "Receive stock",
      issue: "Issue stock",
      reserve: "Create transfer",
      count: "Count available bin",
      quarantine: "Resolve quarantine",
      dispatch: "Dispatch transfer",
      cancel: "Cancel reservation",
      receive: "Record delivery",
      shortfall: "Resolve missing units",
      metadata: "Edit item details",
    };
    let fields = "",
      note = "",
      expected = null;
    if (action === "product")
      fields =
        input("sku", "SKU", "", 'maxlength="40"') +
        input("name", "Item name", "", 'maxlength="200"') +
        numeric("reorder_point", "Reorder point", 10);
    else if (action === "metadata") {
      expected = item.version;
      fields =
        input("name", "Item name", item.name, 'maxlength="200"') +
        numeric("reorder_point", "Reorder point", item.reorder_point);
    } else if (action === "location")
      fields =
        input(
          "code",
          "Location code",
          "",
          'pattern="[A-Z][A-Z0-9-]{0,15}" maxlength="16" placeholder="EAST"',
        ) + input("name", "Location name", "", 'maxlength="80"');
    else if (transfer) {
      expected = transfer.version;
      const remaining =
        transfer.quantity - transfer.good - transfer.damaged - transfer.lost;
      note = `${transfer.reference} · ${transfer.source} to ${transfer.destination} · revision ${expected}.`;
      if (action === "receive") {
        fields = `<div class="form-row">${numeric("good", "Good units", remaining)}${numeric("damaged", "Damaged units", 0)}</div>`;
        note += ` ${remaining} units remain in transit. Damaged units enter quarantine.`;
      }
      if (action === "shortfall")
        note += ` This records all ${remaining} remaining units as lost. Complete any actual receipts first.`;
      if (action === "dispatch")
        note += ` Move ${transfer.quantity} reserved units into transit.`;
      if (action === "cancel")
        note += ` Release ${transfer.quantity} units back to available stock.`;
    } else {
      if (!state.products.length) {
        task("product");
        return;
      }
      if (action === "count") {
        expected = position(id, location()).version;
        fields =
          `<p class="drawer-note">${escape(item.name)} · ${escape(location())}<br>Saved available quantity: ${format(position(id, location()).quantity)} · version ${expected}</p>` +
          numeric(
            "observed",
            "Counted available units",
            position(id, location()).quantity,
          );
        note =
          "Count only the available bin. A reservation, receipt or issue after this form opened makes this count stale.";
      } else {
        fields = productSelect(id || state.products[0].id);
        if (action === "reserve")
          fields += `<div class="form-row">${locationSelect("source", "From", location())}${locationSelect("destination", "To", state.locations.find((row) => row.code !== location())?.code)}</div>`;
        else fields += locationSelect("location", "Location", location());
        fields += numeric("quantity", "Units", 1, 1);
        if (action === "quarantine")
          fields +=
            '<label>Disposition<select name="disposition"><option value="RELEASE">Release to available stock</option><option value="DISCARD">Discard as a stock loss</option></select></label>';
      }
    }
    const reference = transfer
      ? `${transfer.reference}-${action.toUpperCase()}-${transfer.version}`
      : `${action.toUpperCase().slice(0, 3)}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const meta = ["product", "metadata"].includes(action)
      ? ""
      : `<div class="form-meta">${input("reference", action === "reserve" ? "Transfer reference (unique)" : "Operation reference", reference, 'maxlength="80"')}</div>${input("actor", "Operator label", "Local operator", 'maxlength="80"')}<label>Reason<textarea name="reason" required maxlength="500" placeholder="What changed, and why?"></textarea></label>`;
    openDrawer(
      transfer ? "TRANSFER / " + transfer.reference : "STOCK OPERATION",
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
        "The database changed. This saved request cannot be replayed in the new workspace.";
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
          "X-Portfolio-Client": "browser",
          "X-Workspace-ID": request.workspace,
        },
        body: JSON.stringify(request.body),
      });
      let result;
      try {
        result = JSON.parse(text);
      } catch {
        throw new Error(
          "The response was incomplete. The write may have committed; keep its original request.",
        );
      }
      if (!response.ok) {
        if (response.status < 500) savePending(null);
        throw new Error(result.error || `Request failed (${response.status}).`);
      }
      savePending(null);
      drawer.close();
      showToast(
        result.replayed
          ? "Original saved result recovered. No duplicate stock change."
          : `${request.label} saved.`,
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
          `${error.message} Your inputs are preserved. Close and reopen this task to load current quantities before retrying a conflict.`;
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
      "REQUEST RECOVERY",
      `${title("Unconfirmed request", pending.label)}<p class="drawer-note">${retryable ? "Retry uses the exact saved request. An already committed warehouse command returns its original result." : "Item creation has no request receipt. Inspect inventory before deciding whether a new item is needed."}</p><pre class="request-summary">${escape(JSON.stringify(pending.body, null, 2))}</pre><p id="form-error" class="form-error" role="alert">${escape(message)}</p><div class="drawer-buttons">${retryable ? '<button id="retry-pending" class="primary">Retry saved request</button>' : ""}<button id="forget-pending" class="quiet">Stop retrying this request</button></div><p class="drawer-note">Stopping retries does not undo a possible saved change. Check the journal and inventory before issuing a replacement command.</p>`,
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
        ? `Reconciled: ${result.postings_checked} postings, ${result.positions_checked} custody positions. Cached balances, global stock and transfer obligations agree at the audit snapshot.`
        : `Reconciliation failed. Inspect the JSON evidence before further stock changes: ${JSON.stringify(result.errors)}`;
    } catch (error) {
      $("#audit-result").className = "audit-fail";
      $("#audit-result").textContent = error.message;
    } finally {
      $("#audit").disabled = false;
    }
  });
  const planner = document.createElement("button");
  planner.className = "quiet";
  planner.textContent = "Replenishment worksheet";
  $("#inventory-view").append(planner);
  planner.addEventListener("click", () => {
    openDrawer(
      "PLANNING / ALL LOCATIONS",
      `${title("Replenishment")}<p class="drawer-note">A trailing 30-day issue scenario. Reserved, in-transit and quarantined stock do not count as available.</p><form id="plan-form" class="task-form"><div class="form-row">${input("lead_days", "Lead days", 7, 'type="number" min="1" max="365" step="1"')}${input("safety_days", "Safety days", 7, 'type="number" min="0" max="365" step="1"')}</div><button class="primary">Calculate worksheet</button></form><div id="plan-result"></div>`,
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
              "X-Portfolio-Client": "browser",
            },
            body: JSON.stringify(body),
          },
        );
        const result = JSON.parse(text);
        if (!response.ok)
          throw new Error(result.error || "Unable to calculate worksheet.");
        if (!output.isConnected || request !== planSequence) return;
        output.innerHTML = `<h3 class="minor-title">Suggested units to order</h3>${result.items.map((item) => `<div class="receipt-line"><span>${escape(item.name)}<small class="sku">${item.available_stock} available · target ${item.target}</small></span><strong>${format(item.order_quantity)}</strong></div>`).join("")}<p class="table-note">${escape(result.note)}</p><button id="export-plan" class="quiet">Download worksheet CSV</button>`;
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
