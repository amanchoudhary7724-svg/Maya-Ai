export type ImportArchitectureWarningKind = "circular" | "mixed-import" | "none";

export interface ImportArchitectureWarning {
  code?: string;
  message: string;
}

export function classifyImportArchitectureWarning(
  warning: ImportArchitectureWarning,
): ImportArchitectureWarningKind {
  const code = (warning.code ?? "").toUpperCase();
  const message = warning.message.replace(/\r\n?/g, "\n").toLowerCase();

  if (code === "CIRCULAR_DEPENDENCY" || message.includes("circular dependency")) {
    return "circular";
  }

  if (
    code === "MODULE_IS_BOTH_STATIC_AND_DYNAMIC" ||
    (message.includes("dynamically imported") &&
      (message.includes("also statically imported") ||
        message.includes("statically imported")))
  ) {
    return "mixed-import";
  }

  return "none";
}

export function importArchitectureWarningError(
  warning: ImportArchitectureWarning,
): Error | null {
  const kind = classifyImportArchitectureWarning(warning);
  if (kind === "circular") {
    return new Error(`Import architecture error: circular dependency detected. ${warning.message}`);
  }
  if (kind === "mixed-import") {
    return new Error(`Import architecture error: mixed static/dynamic import detected. ${warning.message}`);
  }
  return null;
}

export function createImportArchitectureOnWarn(
  warn: (warning: ImportArchitectureWarning) => void = (warning) => {
    const code = warning.code ? `(${warning.code}) ` : "";
    console.warn(`${code}${warning.message}`);
  },
) {
  return (warning: ImportArchitectureWarning) => {
    const error = importArchitectureWarningError(warning);
    if (error) throw error;
    warn(warning);
  };
}

