import "./jitlessZod.ts";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { router } from "./router.tsx";
import "maplibre-gl/dist/maplibre-gl.css";
import "./styles.css";
import { Viewer } from "./viewer.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("The page has no #root element.");

createRoot(root).render(
  <StrictMode>
    <Viewer>
      <RouterProvider router={router} />
    </Viewer>
  </StrictMode>,
);
