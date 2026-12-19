import "@/content/style.css";
import { startSite } from "@/content/start-site";
import { pageServices } from "@/service/contract/page-services";
import { adapterById } from "@/sites/registry";

export default defineContentScript({
  matches: ["https://www.linkedin.com/*"],
  runAt: "document_idle",
  registration: "runtime",
  main(ctx) {
    const adapter = adapterById("linkedin");
    if (adapter) startSite({ adapter, ctx, services: pageServices() });
  },
});
