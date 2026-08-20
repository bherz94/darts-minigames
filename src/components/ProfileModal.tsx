import { useState } from "react";
import { useTranslation } from "../hooks/useTranslation";
import PlayerAvatar from "./PlayerAvatar";
import {
  Profile,
  deleteAvatarBlob,
  loadAvatarBlob,
  loadProfiles,
  makeProfileId,
  processAvatarFile,
  removeProfile,
  saveAvatarBlob,
  upsertProfile,
} from "../utils/profiles";

interface ProfileModalProps {
  /**
   * Picker mode: tapping a profile assigns it to the slot that opened the modal.
   * Omit to get the manager, where tapping a profile edits it instead.
   */
  onSelect?: (profile: Profile) => void;
  /** Profiles already taken by another slot — listed, but not selectable. */
  disabledIds?: string[];
  onClose: () => void;
}

/** A working draft while creating or editing a profile. */
interface Draft {
  id: string | null;
  name: string;
  /** Thumbnail shown in the form. */
  avatar?: string;
  /**
   * The full-size photo to write on save: a Blob for a freshly picked one,
   * null to delete the stored one, undefined to leave it alone.
   */
  full?: Blob | null;
}

export default function ProfileModal({ onSelect, disabledIds = [], onClose }: ProfileModalProps) {
  const { t } = useTranslation();

  const managing = !onSelect;
  const disabled = new Set(disabledIds);

  const [profiles, setProfiles] = useState<Profile[]>(loadProfiles);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Profile | null>(null);
  /** The photo shown at full size. `revoke` marks a URL we created. */
  const [preview, setPreview] = useState<{ url: string; revoke: boolean } | null>(null);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file
    if (!file || !draft) return;
    try {
      const { thumb, full } = await processAvatarFile(file);
      setDraft({ ...draft, avatar: thumb, full });
    } catch {
      // Ignore an unreadable image and keep the current avatar.
    }
  }

  /** The big photo comes from IndexedDB, or from the pick that has not saved yet. */
  async function openPreview() {
    if (!draft) return;
    const blob = draft.full ?? (draft.id ? await loadAvatarBlob(draft.id) : null);
    if (blob) {
      setPreview({ url: URL.createObjectURL(blob), revoke: true });
    } else if (draft.avatar) {
      // A profile from before the full-size store only has its thumbnail.
      setPreview({ url: draft.avatar, revoke: false });
    }
  }

  function closePreview() {
    if (preview?.revoke) URL.revokeObjectURL(preview.url);
    setPreview(null);
  }

  function saveDraft() {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) return;
    const existing = draft.id ? profiles.find((p) => p.id === draft.id) : undefined;
    const profile: Profile = {
      id: draft.id ?? makeProfileId(),
      name,
      avatar: draft.avatar,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    upsertProfile(profile);
    // The photo is keyed on the id, which a new profile only gets here.
    if (draft.full) void saveAvatarBlob(profile.id, draft.full);
    else if (draft.full === null) void deleteAvatarBlob(profile.id);
    setProfiles(loadProfiles());
    setDraft(null);
    // A freshly created profile goes straight into the slot that asked for one.
    if (!existing && onSelect) onSelect(profile);
  }

  function doDelete(p: Profile) {
    removeProfile(p.id);
    setProfiles(loadProfiles());
    setConfirmDelete(null);
    setDraft(null);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4 py-6"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {draft ? (
          /* ---- Create / edit form ---- */
          <>
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 p-5">
              <h2 className="text-xl font-bold">
                {draft.id ? t("profiles.edit") : t("profiles.new")}
              </h2>
              {draft.id && (
                <button
                  type="button"
                  onClick={() => {
                    const p = profiles.find((x) => x.id === draft.id);
                    if (p) setConfirmDelete(p);
                  }}
                  aria-label={t("profiles.delete")}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-500/10 hover:text-rose-400"
                >
                  🗑️
                </button>
              )}
            </div>

            <div className="flex flex-col gap-5 overflow-y-auto p-5">
              <div className="flex items-center gap-4">
                {/* Tapping the photo opens it big enough to actually look at. */}
                <button
                  type="button"
                  disabled={!draft.avatar}
                  onClick={openPreview}
                  aria-label={t("profiles.viewPhoto")}
                  className={[
                    "shrink-0 rounded-full",
                    draft.avatar ? "cursor-zoom-in transition hover:opacity-80" : "cursor-default",
                  ].join(" ")}
                >
                  <PlayerAvatar
                    name={draft.name}
                    id={draft.id ?? ""}
                    avatar={draft.avatar}
                    sizeClass="h-20 w-20"
                    textClass="text-2xl"
                  />
                </button>
                <div className="flex min-w-0 flex-col gap-2">
                  <div className="flex flex-wrap gap-2">
                    {/* `capture` opens the camera on mobile; desktop falls back to a file dialog. */}
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-sm font-medium text-cyan-300 transition hover:bg-cyan-500/20">
                      📷 {t("profiles.takePhoto")}
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={handleFile}
                        className="hidden"
                      />
                    </label>
                    {/* No `capture` → photo library / file picker. */}
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:bg-slate-700">
                      🖼️ {t("profiles.choosePhoto")}
                      <input type="file" accept="image/*" onChange={handleFile} className="hidden" />
                    </label>
                  </div>
                  {draft.avatar && (
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, avatar: undefined, full: null })}
                      className="text-left text-xs text-slate-500 transition hover:text-rose-400"
                    >
                      {t("profiles.removePhoto")}
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-2 block text-sm text-slate-300">{t("profiles.name")}</label>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value.slice(0, 20) })}
                  placeholder={t("profiles.namePlaceholder")}
                  maxLength={20}
                  autoFocus
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 outline-none transition focus:border-cyan-400"
                />
              </div>
            </div>

            <div className="flex gap-3 border-t border-slate-800 p-4">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="flex-1 rounded-xl border border-slate-600 px-4 py-3 font-medium text-white transition hover:bg-slate-800"
              >
                {t("actions.cancel")}
              </button>
              <button
                type="button"
                onClick={saveDraft}
                disabled={draft.name.trim().length === 0}
                className={[
                  "flex-1 rounded-xl px-4 py-3 font-semibold transition",
                  draft.name.trim().length > 0
                    ? "bg-cyan-400 text-slate-950 hover:opacity-90"
                    : "cursor-not-allowed bg-slate-700 text-slate-400",
                ].join(" ")}
              >
                {t("profiles.save")}
              </button>
            </div>
          </>
        ) : (
          /* ---- Profile list ---- */
          <>
            <div className="border-b border-slate-800 p-5">
              <h2 className="text-xl font-bold">
                {managing ? t("profiles.manage") : t("profiles.choose")}
              </h2>
            </div>

            <div className="flex flex-col gap-2 overflow-y-auto p-3">
              {profiles.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">{t("profiles.empty")}</p>
              ) : (
                profiles.map((p) => {
                  const isDisabled = disabled.has(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={isDisabled}
                      onClick={() =>
                        onSelect
                          ? onSelect(p)
                          : setDraft({ id: p.id, name: p.name, avatar: p.avatar })
                      }
                      className="flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2.5 text-left transition hover:border-cyan-500/50 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-slate-700 disabled:hover:bg-slate-800/60"
                    >
                      <PlayerAvatar name={p.name} id={p.id} avatar={p.avatar} sizeClass="h-10 w-10" />
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-200">
                        {p.name}
                      </span>
                      {isDisabled && (
                        <span className="shrink-0 text-xs uppercase tracking-wide text-slate-500">
                          {t("profiles.inGame")}
                        </span>
                      )}
                      {managing && <span className="shrink-0 text-slate-500">✎</span>}
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex flex-col gap-2 border-t border-slate-800 p-4">
              <button
                type="button"
                onClick={() => setDraft({ id: null, name: "", avatar: undefined })}
                className="w-full rounded-xl bg-cyan-400 px-4 py-3 font-semibold text-slate-950 transition hover:opacity-90"
              >
                + {t("profiles.new")}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-xl border border-slate-600 px-4 py-3 font-medium text-white transition hover:bg-slate-800"
              >
                {managing ? t("profiles.close") : t("actions.cancel")}
              </button>
            </div>
          </>
        )}

        {confirmDelete && (
          <div
            className="absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-slate-950/70 px-6"
            onClick={() => setConfirmDelete(null)}
          >
            <div
              className="w-full max-w-xs rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <p className="text-sm font-medium text-slate-200">
                {t("profiles.deleteConfirm", { name: confirmDelete.name })}
              </p>
              <p className="mt-2 text-xs text-slate-500">{t("profiles.deleteHint")}</p>
              <div className="mt-5 flex gap-3">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(null)}
                  className="flex-1 rounded-xl border border-slate-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                >
                  {t("actions.cancel")}
                </button>
                <button
                  type="button"
                  onClick={() => doDelete(confirmDelete)}
                  className="flex-1 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm font-medium text-rose-200 transition hover:bg-rose-500/20"
                >
                  {t("profiles.delete")}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {preview && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/90 p-6"
          onClick={(e) => {
            // Closing the photo must not close the profile modal underneath.
            e.stopPropagation();
            closePreview();
          }}
        >
          {/* Sized off the viewport so a square photo always fits whole. */}
          <img
            src={preview.url}
            alt=""
            className="size-[min(85vw,70vh,24rem)] rounded-2xl object-cover shadow-2xl"
          />
          <button
            type="button"
            aria-label={t("profiles.close")}
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-slate-800/80 text-slate-200 transition hover:bg-slate-700"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
