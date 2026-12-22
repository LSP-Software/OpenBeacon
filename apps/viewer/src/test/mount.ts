import { act, type ReactNode } from "react";

export const mount = async () => {
  const events = { addEventListener: () => {}, removeEventListener: () => {} };
  const ownerDocument = { ...events, activeElement: null, nodeType: 9 };
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: { ...events, HTMLIFrameElement: class {}, document: ownerDocument },
  });
  const { createRoot } = await import("react-dom/client");
  const container = { ...events, nodeName: "DIV", nodeType: 1, ownerDocument, tagName: "DIV" };
  const root = createRoot(container as unknown as Element);
  return {
    render: (node: ReactNode) => act(async () => root.render(node)),
    unmount: () => act(async () => root.unmount()),
  };
};
