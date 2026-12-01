import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { WaitingForNewViewer } from "./ReloadPage.tsx";

describe("waiting for a newer web viewer", () => {
  test("on the hosted service, says the web viewer is being updated", () => {
    const html = renderToStaticMarkup(<WaitingForNewViewer selfHosted={false} />);
    expect(html).toContain("Updating the web viewer");
    expect(html).toContain("The web viewer is being updated. Try again in a few minutes.");
  });

  test("on a self-hosted server, asks for the web viewer to be updated", () => {
    const html = renderToStaticMarkup(<WaitingForNewViewer selfHosted />);
    expect(html).toContain("Your web viewer needs updating");
    expect(html).toContain(
      "This web viewer is older than your server. Ask whoever runs your server to update it.",
    );
    expect(html).not.toContain("being updated");
  });
});
