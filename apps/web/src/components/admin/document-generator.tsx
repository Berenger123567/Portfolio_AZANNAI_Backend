"use client";

import { useState } from "react";
import { adminDownload, AdminApiError } from "@/lib/admin-client";
import { AdminNotice } from "./page-header";

export function DocumentGenerator() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function generate() {
    setBusy(true);
    setError("");
    setSuccess("");

    try {
      await adminDownload("/api/admin/document/pdf", "Dossier-Portfolio.pdf");
      setSuccess("Document généré. Le téléchargement a démarré.");
    } catch (cause) {
      setError(
        cause instanceof AdminApiError
          ? cause.message
          : "Impossible de générer le document. Réessayez.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-form__actions">
      <button
        type="button"
        className="admin-button"
        onClick={generate}
        disabled={busy}
      >
        {busy ? "Génération…" : "Générer le document PDF"}
      </button>
      <AdminNotice type="error">{error}</AdminNotice>
      <AdminNotice type="success">{success}</AdminNotice>
    </div>
  );
}
