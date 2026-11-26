import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/mulish/latin-500.css";
import "@fontsource/mulish/latin-700.css";
import App from "./App";
import "./styles.css";
import "./app.css";

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
