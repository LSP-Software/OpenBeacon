import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { AppFrame } from "./components/AppFrame.tsx";
import { Panel } from "./components/Panel.tsx";
import { SettingsPanel } from "./components/SettingsPanel.tsx";

const rootRoute = createRootRoute({ component: AppFrame });

const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: "/", component: () => null }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/places",
    component: () => <Panel title="Places" side="left" />,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/history",
    component: () => <Panel title="History" side="left" wide />,
  }),
  createRoute({ getParentRoute: () => rootRoute, path: "/settings", component: SettingsPanel }),
]);

export const router = createRouter({ routeTree, history: createHashHistory() });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
