import { mount } from "svelte";
import "../../ui/styles/index.css";
import "../../ui/popup/popup.css";
import App from "./App.svelte";

const target = document.getElementById("app");
if (!target) throw new Error("Popup has no #app element");
mount(App, { target });
