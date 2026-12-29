// ==================================
// ORDER FORM ELEMENTS
// ==================================

const orderModal = document.getElementById("orderModal");
const orderForm = document.getElementById("orderForm");

const modalTitle = document.getElementById("modalTitle");
const modalDescription = document.getElementById("modalDescription");

const selectedProduct = document.getElementById("selectedProduct");
const orderType = document.getElementById("orderType");
const orderProductId = document.getElementById("orderProductId");

const optionsRow = document.getElementById("optionsRow");
const sizeGroup = document.getElementById("sizeGroup");
const orderSize = document.getElementById("orderSize");
const colourGroup = document.getElementById("colourGroup");
const orderColour = document.getElementById("orderColour");

const uploadGroup = document.getElementById("uploadGroup");
const referenceImage = document.getElementById("referenceImage");
const fileName = document.getElementById("fileName");

const customerName = document.getElementById("customerName");
const customerPhone = document.getElementById("customerPhone");
const customerAddress = document.getElementById("customerAddress");
const productQuantity = document.getElementById("productQuantity");
const orderNotes = document.getElementById("orderNotes");

const orderError = document.getElementById("orderError");
const orderSubmit = document.getElementById("orderSubmit");

const orderResult = document.getElementById("orderResult");
const orderResultTitle = document.getElementById("orderResultTitle");
const confirmName = document.getElementById("confirmName");
const confirmSummary = document.getElementById("confirmSummary");
const confirmReference = document.getElementById("confirmReference");
const confirmFollowUp = document.getElementById("confirmFollowUp");
const confirmDone = document.getElementById("confirmDone");

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

let activeProduct = null;


// ==================================
// HELPERS
// ==================================

function fillOptions(select, values, placeholder) {
    select.innerHTML = "";
    const placeholderOption = document.createElement("option");
    placeholderOption.value = "";
    placeholderOption.textContent = placeholder;
    select.appendChild(placeholderOption);

    values.forEach((value) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value;
        select.appendChild(option);
    });
}

function showFormError(message) {
    orderError.textContent = message;
    orderError.hidden = false;
}

function clearFormError() {
    orderError.textContent = "";
    orderError.hidden = true;
}

function setSubmitting(isSubmitting) {
    orderSubmit.disabled = isSubmitting;
    if (isSubmitting) {
        orderSubmit.textContent = "Submitting…";
        return;
    }
    orderSubmit.textContent =
        orderType.value === "custom" ? "Submit Enquiry →" : "Place Order →";
}

function resetReferenceImage() {
    referenceImage.value = "";
    fileName.textContent = "Choose a JPEG, PNG or WebP image under 5 MB.";
}


// ==================================
// OPEN ORDER MODAL
// ==================================

function openOrderModal(product, type = "product") {
    activeProduct =
        type === "product" && product && typeof product === "object"
            ? product
            : null;

    orderForm.reset();
    orderForm.hidden = false;
    orderResult.hidden = true;
    clearFormError();

    const name = activeProduct
        ? activeProduct.name
        : typeof product === "string"
            ? product
            : "Custom Product Enquiry";

    selectedProduct.value = name;
    orderType.value = type;
    orderProductId.value = activeProduct?.id ?? "";

    const sizes = Array.isArray(activeProduct?.sizes) ? activeProduct.sizes : [];
    const colours = Array.isArray(activeProduct?.colours) ? activeProduct.colours : [];

    fillOptions(orderSize, sizes, "Select a size");
    fillOptions(orderColour, colours, "Select a colour");
    orderSize.required = sizes.length > 0;
    orderColour.required = colours.length > 0;
    sizeGroup.hidden = sizes.length === 0;
    colourGroup.hidden = colours.length === 0;
    optionsRow.hidden = sizes.length === 0 && colours.length === 0;

    uploadGroup.hidden = type !== "custom";
    resetReferenceImage();

    const stockTracked =
        activeProduct && Number.isInteger(activeProduct.quantity);
    productQuantity.max = stockTracked
        ? String(Math.max(activeProduct.quantity, 1))
        : "99";
    productQuantity.value = "1";

    modalTitle.textContent =
        type === "custom" ? "Custom Product Enquiry" : "Place Your Order";
    modalDescription.textContent =
        type === "custom"
            ? "Tell us what you're looking for and we'll get back to you."
            : "Enter your details and we'll get back to you.";

    setSubmitting(false);
    orderModal.hidden = false;
    document.body.style.overflow = "hidden";
}


// ==================================
// CLOSE ORDER MODAL
// ==================================

function closeOrderModal() {
    orderModal.hidden = true;
    document.body.style.overflow = "";
    activeProduct = null;
}

document.getElementById("closeModal").addEventListener("click", closeOrderModal);
confirmDone.addEventListener("click", closeOrderModal);

orderModal.addEventListener("click", (event) => {
    if (event.target === orderModal) {
        closeOrderModal();
    }
});

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !orderModal.hidden) {
        closeOrderModal();
    }
});


// ==================================
// CUSTOM ENQUIRY
// ==================================

document.getElementById("customOrderBtn").addEventListener("click", () => {
    openOrderModal("Custom Product Enquiry", "custom");
});


// ==================================
// IMAGE UPLOAD DISPLAY
// ==================================

referenceImage.addEventListener("change", () => {
    const file = referenceImage.files[0];

    if (!file) {
        resetReferenceImage();
        return;
    }

    if (!IMAGE_TYPES.includes(file.type)) {
        resetReferenceImage();
        fileName.textContent = "Please choose a JPEG, PNG or WebP image.";
        return;
    }

    if (file.size > MAX_IMAGE_BYTES) {
        resetReferenceImage();
        fileName.textContent = "Image must not exceed 5 MB.";
        return;
    }

    fileName.textContent = file.name;
});


// ==================================
// REFERENCE IMAGE UPLOAD
// ==================================

async function uploadReferenceImage(file) {
    const response = await fetch("/api/uploads/order-image", {
        method: "POST",
        headers: { "Content-Type": file.type },
        credentials: "same-origin",
        body: file,
    });

    let data = {};
    try {
        data = await response.json();
    } catch {
        data = {};
    }

    if (!response.ok || typeof data?.url !== "string") {
        throw new Error(
            data?.error || "Couldn't upload that image. Please try again."
        );
    }

    return data.url;
}


// ==================================
// SUBMIT ORDER
// ==================================

orderForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearFormError();

    if (!orderForm.reportValidity()) return;

    const type = orderType.value;
    const name = customerName.value.trim();
    const phone = customerPhone.value.trim();

    setSubmitting(true);

    try {
        let customImageUrl = "";
        const file = referenceImage.files[0];

        if (type === "custom" && file) {
            customImageUrl = await uploadReferenceImage(file);
        }

        const payload = {
            type,
            productId: type === "product" ? orderProductId.value : undefined,
            customerName: name,
            phone,
            address: customerAddress.value.trim(),
            quantity: Number(productQuantity.value),
            size: sizeGroup.hidden ? "" : orderSize.value,
            colour: colourGroup.hidden ? "" : orderColour.value,
            notes: orderNotes.value.trim(),
            customImageUrl,
        };

        const response = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify(payload),
        });

        let data = {};
        try {
            data = await response.json();
        } catch {
            data = {};
        }

        if (!response.ok) {
            throw new Error(
                data?.error ||
                    "We couldn't submit your order right now. Please try again."
            );
        }

        const order = data?.order ?? {};

        orderResultTitle.textContent =
            type === "custom" ? "Enquiry received!" : "Order received!";
        confirmName.textContent = name;
        confirmSummary.textContent =
            type === "custom"
                ? "Your enquiry has been saved and sent to PopStore."
                : "Your order has been saved and sent to PopStore.";
        confirmReference.textContent = order.reference || "";
        confirmFollowUp.textContent =
            type === "custom"
                ? "Our team will review your reference image and details, then contact you to discuss your custom piece."
                : "Our team will confirm availability, delivery time and payment when we call.";

        orderForm.hidden = true;
        orderResult.hidden = false;
        orderModal.querySelector(".order-modal").scrollTop = 0;
    } catch (error) {
        showFormError(
            error?.message ||
                "We couldn't submit your order right now. Please try again."
        );
    } finally {
        setSubmitting(false);
    }
});
