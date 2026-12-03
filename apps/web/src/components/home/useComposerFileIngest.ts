import { type ChangeEvent, useEffect, useRef, useState } from "react";
import {
  type ComposerEmbed,
  createFileDropHandlers,
  isImageFile,
  loadFileEmbeds,
  MAX_BATCH_FILES,
  trackLoadedBlobUrls,
  uploadImageAttachment,
} from "./composerEmbeds.ts";

export interface ScreenedFiles {
  readonly accepted: ReadonlyArray<File>;
  readonly error: string | null;
}

const acceptAnyFile = (files: ReadonlyArray<File>): ScreenedFiles => ({
  accepted: files,
  error: null,
});

export function useComposerFileIngest({
  insertEmbeds,
  screenFiles = acceptAnyFile,
  uploadImage = uploadImageAttachment,
}: {
  readonly insertEmbeds: (embeds: ReadonlyArray<ComposerEmbed>) => void;
  readonly screenFiles?: ((files: ReadonlyArray<File>) => ScreenedFiles) | undefined;
  readonly uploadImage?: typeof uploadImageAttachment;
}) {
  const [dragging, setDragging] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const dragDepthRef = useRef(0);
  const blobUrlsRef = useRef(new Set<string>());

  const revokeBlobUrls = () => {
    for (const url of blobUrlsRef.current) URL.revokeObjectURL(url);
    blobUrlsRef.current.clear();
  };

  useEffect(() => revokeBlobUrls, []);

  const addFiles = async (candidates: ReadonlyArray<File>) => {
    if (candidates.length === 0) return;
    const { accepted: files, error: screenError } = screenFiles(candidates);
    const imageCount = files.slice(0, MAX_BATCH_FILES).filter(isImageFile).length;
    setUploadError(screenError);
    if (imageCount > 0) setUploadingCount((n) => n + imageCount);
    try {
      let firstError = screenError;
      const loaded = await loadFileEmbeds(files, {
        uploadAttachment: uploadImage,
        onError: (message) => {
          firstError ??= message;
        },
      });
      trackLoadedBlobUrls(blobUrlsRef.current, loaded);
      if (loaded.length > 0) insertEmbeds(loaded);
      if (firstError !== null) setUploadError(firstError);
    } finally {
      if (imageCount > 0) setUploadingCount((n) => Math.max(0, n - imageCount));
    }
  };

  const onFilesPicked = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    await addFiles(Array.from(files));
    event.target.value = "";
  };

  const dropHandlers = createFileDropHandlers({
    depthRef: dragDepthRef,
    setDragging,
    onFiles: (files) => void addFiles(files),
  });

  return {
    blobUrlsRef,
    revokeBlobUrls,
    dragging,
    uploadingCount,
    uploadError,
    clearUploadError: () => setUploadError(null),
    addFiles,
    onFilesPicked,
    dropHandlers,
  };
}
