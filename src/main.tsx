import { createRoot } from "react-dom/client";
import "./index.css";
import App from "@/app/App";
import AppErrorBoundary from "@/components/AppErrorBoundary";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);
