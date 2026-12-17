import type { Contrast } from "../../../types/messages";

/**
 * On `<body>`, beside `data-theme`: index.css holds each theme's high-contrast values under
 * `[data-theme][data-contrast="high"]`, so popovers and toasts portalled to the body follow it too
 * (CC3-T88).
 */
export function applyContrast(contrast: Contrast | undefined): void {
  if (contrast === "high") document.body.dataset.contrast = "high";
  else delete document.body.dataset.contrast;
}
