"use client";

import { createContext, useContext } from "react";

/** Links of the pictures on this page, by upload id, for the picture blocks inside the editor. */
const Pictures = createContext<Record<string, string>>({});

export const BlogPicturesProvider = Pictures.Provider;
export const usePictureUrl = (assetId: string | null) => {
  const urls = useContext(Pictures);
  return assetId ? (urls[assetId] ?? null) : null;
};
