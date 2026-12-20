import "./plataforma"; // primero: configura el POS antes de pintar nada
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
// Las fuentes de la marca van dentro de la app (sin Google ni internet): Inter
// para el texto y Cormorant Garamond para los títulos, como la web.
import "@fontsource-variable/inter/wght.css";
import "@fontsource/cormorant-garamond/latin-400.css";
import "@fontsource/cormorant-garamond/latin-500.css";
import "@fontsource/cormorant-garamond/latin-600.css";
import "./styles.css";

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
