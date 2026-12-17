import { mount } from "svelte";
import "../../ui/styles/index.css";
import "../../ui/popup/popup.css";
import { initScheme } from "../../ui/color-scheme";
import App from "./App.svelte";

initScheme();
const target = document.getElementById("app");
if (!target) throw new Error("Popup has no #app element");
mount(App, { target });
