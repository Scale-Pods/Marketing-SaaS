/**
 * Razorpay's payment window, opened over our own screen so the person comes back to where they were.
 * Nothing it reports is trusted: the plan changes only when Razorpay tells our server.
 */
const SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";

interface CheckoutOptions {
  key: string;
  subscription_id: string;
  name: string;
  description: string;
  handler: () => void;
  modal: { ondismiss: () => void };
}

declare global {
  interface Window {
    Razorpay?: new (options: CheckoutOptions) => { open: () => void };
  }
}

function loadScript(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const tag = document.createElement("script");
    tag.src = SCRIPT;
    tag.async = true;
    tag.onload = () => resolve(Boolean(window.Razorpay));
    tag.onerror = () => {
      tag.remove();
      resolve(false);
    };
    document.body.appendChild(tag);
  });
}

/** Returns false when the window could not be loaded (an ad blocker, no connection). */
export async function openPaymentWindow(opts: {
  keyId: string;
  subscriptionId: string;
  description: string;
  onPaid: () => void;
  onClosed: () => void;
}): Promise<boolean> {
  if (!opts.keyId || !(await loadScript())) return false;
  new window.Razorpay!({
    key: opts.keyId,
    subscription_id: opts.subscriptionId,
    name: "ScalePods Growth OS",
    description: opts.description,
    handler: opts.onPaid,
    modal: { ondismiss: opts.onClosed },
  }).open();
  return true;
}
