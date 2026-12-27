import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { AppFrame } from "./components/AppFrame.tsx";
import { FeedbackPanel } from "./components/FeedbackPanel.tsx";
import { HistoryPanel } from "./components/HistoryPanel.tsx";
import { PlacesPanel } from "./components/PlacesPanel.tsx";
import { SettingsPanel } from "./components/SettingsPanel.tsx";

const rootRoute = createRootRoute({ component: AppFrame });

const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: "/", component: () => null }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/places",
    component: PlacesPanel,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/history",
    component: HistoryPanel,
  }),
  createRoute({ getParentRoute: () => rootRoute, path: "/settings", component: SettingsPanel }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings/feedback",
    component: () => <FeedbackPanel side="right" />,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/feedback",
    component: () => <FeedbackPanel side="besideControls" />,
  }),
]);

export const router = createRouter({ routeTree, history: createHashHistory() });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
