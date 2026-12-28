// FM8 to FS1R, by Wouter van Nifterick
import "@fontsource-variable/doto/wght.css";
import "@fontsource-variable/saira/wdth.css";
import "./styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";

// Not where somebody types: that is where a paste comes from.
addEventListener("contextmenu", (event) => { if (!(event.target instanceof Element && event.target.closest("input:not([type=radio], [type=checkbox], [type=range])"))) event.preventDefault(); });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
