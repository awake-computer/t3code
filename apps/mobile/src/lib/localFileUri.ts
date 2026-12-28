/**
 * Whether the address is a file on this phone, which is read or copied, never downloaded. Awake's
 * build gives every file of a box as one (FDD-0074 §6.4).
 */
export const isLocalFileUri = (uri: string) => /^(file|content):/.test(uri);
