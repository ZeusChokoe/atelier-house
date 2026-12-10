import { products } from "./catalog.js";

const formatPrice = (cents) => new Intl.NumberFormat("en-ZA", {
  style: "currency", currency: "ZAR", maximumFractionDigits: 0
}).format(cents / 100);
const cart = new Map();
const grid = document.querySelector("#product-grid");
const drawer = document.querySelector(".cart-drawer");
const backdrop = document.querySelector(".drawer-backdrop");

try {
  const saved = JSON.parse(localStorage.getItem("atelier-house-bag") || "[]");
  for (const item of saved) {
    const product = products.find((entry) => entry.id === item.id);
    if (product && Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= 10) {
      cart.set(product.id, { product, quantity: item.quantity });
    }
  }
} catch (error) {
  console.warn("The saved bag could not be restored:", error.message);
}

grid.innerHTML = products.map((product, index) => `
  <article class="product-card">
    <div class="product-image-wrap">
      <img src="https://images.unsplash.com/${product.image}?auto=format&fit=crop&w=900&q=80" alt="${product.alt}" loading="lazy">
      <span class="product-edition">${String(index + 1).padStart(2, "0")} / 06</span>
      <button class="add-to-bag" data-product-id="${product.id}" aria-label="Add ${product.name} to bag">Add to bag <span aria-hidden="true">+</span></button>
    </div>
    <div class="product-details"><div><span class="product-designer">${product.designer}</span><h3>${product.name}</h3><button class="try-on-button" data-product-id="${product.id}">Try on ↗</button></div><span class="product-price">${formatPrice(product.price)}</span></div>
  </article>
`).join("");

function updateCart() {
  const entries = [...cart.values()];
  try {
    localStorage.setItem("atelier-house-bag", JSON.stringify(entries.map(({ product, quantity }) => ({ id: product.id, quantity }))));
  } catch (error) {
    console.warn("The bag could not be saved for your next visit:", error.message);
  }
  const count = entries.reduce((sum, item) => sum + item.quantity, 0);
  const total = entries.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  document.querySelector(".bag-count").textContent = count;
  document.querySelector(".drawer-count").textContent = `(${count})`;
  document.querySelector(".subtotal").textContent = formatPrice(total);
  document.querySelector(".empty-bag").hidden = count > 0;
  document.querySelector(".cart-items").innerHTML = entries.map(({ product, quantity }) => `
    <div class="cart-item">
      <img src="https://images.unsplash.com/${product.image}?auto=format&fit=crop&w=240&q=65" alt="">
      <div class="cart-item-info"><span class="product-designer">${product.designer}</span><h3>${product.name}</h3><span>${formatPrice(product.price)}</span>
        <div class="quantity-controls"><button data-change="-1" data-product-id="${product.id}" aria-label="Remove one ${product.name}">−</button><span>${quantity}</span><button data-change="1" data-product-id="${product.id}" aria-label="Add one ${product.name}">+</button></div>
      </div>
    </div>`).join("");
}

function setDrawerOpen(open) {
  drawer.setAttribute("aria-hidden", String(!open));
  backdrop.hidden = !open;
  document.body.classList.toggle("drawer-open", open);
  if (open) drawer.querySelector(".close-drawer").focus();
  else document.querySelector(".bag-button").focus();
}

grid.addEventListener("click", (event) => {
  const button = event.target.closest(".add-to-bag");
  if (!button) return;
  const product = products.find((entry) => entry.id === button.dataset.productId);
  const current = cart.get(product.id);
  cart.set(product.id, { product, quantity: Math.min(10, (current?.quantity || 0) + 1) });
  updateCart();
  setDrawerOpen(true);
});

grid.addEventListener("click", (event) => {
  const button = event.target.closest(".try-on-button");
  if (!button) return;
  document.querySelector("#fit-garment").value = button.dataset.productId;
  document.querySelector("#fit-garment").dispatchEvent(new Event("change"));
  document.querySelector("#fit-studio").scrollIntoView({ behavior: "smooth" });
});

const fitInputs = Object.fromEntries(["height", "bust", "waist", "hips"].map((key) => [key, document.querySelector(`#fit-${key}`)]));
const measurementBounds = { height: [130, 220], bust: [60, 160], waist: [45, 150], hips: [60, 170] };
const bodyProfiles = {
  studio: { height: 170, bust: 88, waist: 72, hips: 96 },
  petite: { height: 158, bust: 82, waist: 68, hips: 92 },
  tall: { height: 180, bust: 104, waist: 88, hips: 114 }
};
const fitGarment = document.querySelector("#fit-garment");
const fitEstimate = document.querySelector(".fit-estimate");
const fitEstimateDetails = document.querySelector(".fit-estimate-details");
const fitStatus = document.querySelector(".nedo-status");
const nedoButton = document.querySelector(".nedo-drape-button");
const nedoMessage = document.querySelector(".nedo-message");
let nedoAvailable = false;
fitGarment.innerHTML = products.map((product) =>
  `<option value="${product.id}">${product.name} — ${product.designer}</option>`
).join("");

function currentMeasurements() {
  return Object.fromEntries(Object.entries(fitInputs).map(([key, input]) => [key, Number(input.value)]));
}

function updateFitEstimate() {
  const garment = products.find((product) => product.id === fitGarment.value);
  const body = currentMeasurements();
  const measurementsValid = Object.entries(measurementBounds).every(([key, [min, max]]) =>
    Number.isInteger(body[key]) && body[key] >= min && body[key] <= max);
  window.dispatchEvent(new CustomEvent("atelier-fit-change", {
    detail: { productId: garment.id, measurements: body, valid: measurementsValid }
  }));
  nedoButton.hidden = !nedoAvailable || !garment.fit || !measurementsValid;
  if (!measurementsValid) {
    fitEstimate.textContent = "Check your measurements";
    fitEstimateDetails.textContent = "Enter values within the ranges shown to update this preview.";
    return;
  }
  if (!garment.fit) {
    fitEstimate.textContent = "Accessory preview";
    fitEstimateDetails.textContent = "No body-fit estimate for this piece.";
    return;
  }
  const eases = [
    { label: "Bust", value: garment.fit.bust === null ? null : garment.fit.bust - body.bust },
    { label: "Waist", value: garment.fit.waist - body.waist },
    { label: "Hip", value: garment.fit.hips - body.hips }
  ].filter((entry) => entry.value !== null);
  const tightest = eases.reduce((tight, current) => current.value < tight.value ? current : tight);
  fitEstimate.textContent = tightest.value < 0
    ? `Tension at ${tightest.label.toLowerCase()} (demo estimate)`
    : tightest.value < 5
      ? `Close at ${tightest.label.toLowerCase()} (demo estimate)`
      : `Approx. ${tightest.value} cm ease at ${tightest.label.toLowerCase()}`;
  fitEstimateDetails.textContent = `Illustrative sample garment measurements · bust ${garment.fit.bust || "—"} / waist ${garment.fit.waist} / hip ${garment.fit.hips} cm. Not a real SKU size chart.`;
}

document.querySelector("#body-profile").addEventListener("change", (event) => {
  const selected = bodyProfiles[event.currentTarget.value];
  if (selected) {
    for (const [key, input] of Object.entries(fitInputs)) input.value = selected[key];
  }
  updateFitEstimate();
});
for (const input of Object.values(fitInputs)) input.addEventListener("input", updateFitEstimate);
for (const input of Object.values(fitInputs)) {
  input.addEventListener("input", () => { document.querySelector("#body-profile").value = "custom"; });
}
fitGarment.addEventListener("change", updateFitEstimate);
updateFitEstimate();

fetch("/api/simulation/status")
  .then((response) => response.json())
  .then((status) => {
    if (status.available) {
      nedoAvailable = true;
      fitStatus.textContent = "NeDO drape service connected. Sending a motion-study request shares the selected garment and body measurements with that service.";
      updateFitEstimate();
    } else {
      fitStatus.textContent = status.configured
        ? "NeDO adapter is configured but not responding. The local 3D fitting room is still available."
        : "NeDO drape requires a separately deployed adapter, garment/body assets, and a compatible checkpoint. The local 3D fitting room works without it.";
    }
  })
  .catch((error) => console.warn("Optional motion-study status could not be checked:", error.message));

nedoButton.addEventListener("click", async () => {
  nedoButton.disabled = true;
  nedoMessage.textContent = "Sending selected garment and measurements to the NeDO adapter…";
  try {
    const response = await fetch("/api/simulation/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ product_id: fitGarment.value, measurements: currentMeasurements() })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The drape study could not be started.");
    nedoMessage.textContent = `NeDO job ${result.status} · ${result.job_id}. This prototype does not display a simulated result yet.`;
  } catch (error) {
    nedoMessage.textContent = error.message;
  } finally {
    nedoButton.disabled = false;
  }
});

document.querySelector(".cart-items").addEventListener("click", (event) => {
  const button = event.target.closest("[data-change]");
  if (!button) return;
  const current = cart.get(button.dataset.productId);
  if (!current) return;
  const next = current.quantity + Number(button.dataset.change);
  if (next < 1) cart.delete(button.dataset.productId);
  else cart.set(button.dataset.productId, { ...current, quantity: Math.min(10, next) });
  updateCart();
});

document.querySelector(".bag-button").addEventListener("click", () => setDrawerOpen(true));
document.querySelector(".close-drawer").addEventListener("click", () => setDrawerOpen(false));
backdrop.addEventListener("click", () => setDrawerOpen(false));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && drawer.getAttribute("aria-hidden") === "false") setDrawerOpen(false);
});
document.querySelector(".menu-toggle").addEventListener("click", (event) => {
  const button = event.currentTarget;
  const nav = document.querySelector(".mobile-nav");
  const open = button.getAttribute("aria-expanded") !== "true";
  button.setAttribute("aria-expanded", String(open));
  nav.hidden = !open;
});
document.querySelector(".mobile-nav").addEventListener("click", (event) => {
  if (event.target.closest("a")) {
    document.querySelector(".mobile-nav").hidden = true;
    document.querySelector(".menu-toggle").setAttribute("aria-expanded", "false");
  }
});

const paymentParams = new URLSearchParams(location.search);
const paymentMessage = paymentParams.get("payment");
if (paymentMessage) {
  setDrawerOpen(true);
  const message = document.querySelector(".checkout-message");
  if (paymentMessage === "cancelled") {
    message.textContent = "Checkout was cancelled. Your selection is still here.";
  } else {
    const orderId = paymentParams.get("m_payment_id");
    message.textContent = "Checking your payment with PayFast…";
    if (orderId) {
      fetch(`/api/orders/${encodeURIComponent(orderId)}`)
        .then(async (response) => {
          const order = await response.json();
          if (!response.ok) throw new Error(order.error || "Order could not be found.");
          if (order.state === "paid") {
            cart.clear();
            updateCart();
            message.textContent = "Payment confirmed. Thank you for choosing independent design.";
          } else {
            message.textContent = "Your payment is processing. We’ll confirm it as soon as PayFast notifies us.";
          }
        })
        .catch((error) => { message.textContent = error.message; });
    } else {
      message.textContent = "You’ve returned from PayFast. Your order will be confirmed once payment is verified.";
    }
  }
}

document.querySelector(".checkout-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const message = document.querySelector(".checkout-message");
  if (cart.size === 0) {
    message.textContent = "Add a piece to your bag before checking out.";
    return;
  }
  button.disabled = true;
  button.innerHTML = "Preparing your checkout…";
  message.textContent = "";
  try {
    const response = await fetch("/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: [...cart.values()].map(({ product, quantity }) => ({ id: product.id, quantity })) })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Checkout could not be started.");
    const form = document.querySelector(".payfast-form");
    form.action = result.action;
    form.replaceChildren(...Object.entries(result.fields).map(([name, value]) => {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      return input;
    }));
    form.submit();
  } catch (error) {
    message.textContent = error.message;
    button.disabled = false;
    button.innerHTML = 'Continue to checkout <span aria-hidden="true">↗</span>';
  }
});

document.querySelector(".newsletter-form").addEventListener("submit", (event) => {
  event.preventDefault();
  document.querySelector(".newsletter-message").textContent = "Thank you. You’re on the list.";
  event.currentTarget.reset();
});

updateCart();
