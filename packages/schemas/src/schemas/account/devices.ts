import { DeviceIcon } from "../../enums.ts";
import z from "zod";
import { isVisibleName } from "./fields.ts";

export const deviceIconSchema = z.enum(DeviceIcon);

export const deviceNameSchema = z
  .string()
  .trim()
  .min(1, { message: "Name is required" })
  .max(40, { message: "Name must be at most 40 characters" })
  .refine(isVisibleName, {
    message: "Name contains invalid characters",
  });

export const updateDeviceSchema = z.object({
  deviceId: z.string().min(1).max(128),
  name: deviceNameSchema.optional(),
  icon: deviceIconSchema.optional(),
});

export const removeDeviceSchema = z.object({
  deviceId: z.string().min(1).max(128),
});

export const deviceLinkIdSchema = z.object({
  linkId: z.uuid(),
});

export const approveDeviceLinkSchema = z.object({
  linkId: z.uuid(),
  enc: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  ciphertext: z.base64().min(1).max(200_000),
});

export const uploadViewerLinkSchema = z.object({
  linkId: z.uuid().toLowerCase(),
  collectTokenHash: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  enc: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  ciphertext: z.base64().min(1).max(200_000),
});

export const signOutViewerSchema = z.object({
  sessionId: z.string().min(1).max(128),
});

export const collectViewerLinkSchema = z.object({
  linkId: z.uuid().toLowerCase(),
  collectToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  sharedComputer: z.boolean().optional(),
});
