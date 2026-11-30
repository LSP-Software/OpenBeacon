const { withDangerousMod, withXcodeProject } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const sharedMapAssets = () =>
  path.join(path.dirname(require.resolve("@openbeacon/client-core/package.json")), "assets/map");

const withMapFonts = (config, { source = sharedMapAssets() } = {}) => {
  config = withDangerousMod(config, [
    "android",
    async (mod) => {
      const destination = path.join(
        mod.modRequest.platformProjectRoot,
        "app/src/main/assets/map-assets",
      );
      fs.rmSync(path.join(mod.modRequest.platformProjectRoot, "app/src/main/assets/map-fonts"), {
        recursive: true,
        force: true,
      });
      fs.rmSync(destination, { recursive: true, force: true });
      fs.cpSync(source, destination, { recursive: true });
      return mod;
    },
  ]);
  return withXcodeProject(config, (mod) => {
    const project = mod.modResults;
    if (!project.pbxGroupByName("Resources")) {
      const group = project.addPbxGroup([], "Resources");
      delete group.pbxGroup.path;
      project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
    }
    const reference = path.relative(mod.modRequest.platformProjectRoot, source);
    for (const old of ["../assets/map/fonts", "../assets/map"]) {
      if (old !== reference && project.hasFile(old)) project.removeResourceFile(old);
    }
    if (!project.hasFile(reference)) {
      project.addResourceFile(reference, { lastKnownFileType: "folder" });
    }
    return mod;
  });
};

module.exports = withMapFonts;
