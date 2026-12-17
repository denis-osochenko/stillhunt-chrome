import { mount } from "svelte";
import "../../ui/styles/index.css";
import { initScheme } from "../../ui/color-scheme";
import { PRODUCT_NAME } from "../../config";
import App from "./App.svelte";

initScheme();
document.title = `${PRODUCT_NAME} settings`;
// Onboarding until a tracker is configured (or with `?onboarding=1`, how the installer opens it), then the settings sections.
const target = document.getElementById("app");
if (!target) throw new Error("Options page has no #app element");
mount(App, { target });
