import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function svgProps(size: number, props: SVGProps<SVGSVGElement>): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    ...props,
  };
}

export function ChipIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <rect x="9" y="9" width="6" height="6" />
      <path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3" />
    </svg>
  );
}

export function FilesIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
    </svg>
  );
}

export function SearchIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.35-4.35" />
    </svg>
  );
}

export function LibraryIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <path d="M3 4h4v16H3zM10 4h4v16h-4zM17 5l3-1 4 15-3 1z" />
    </svg>
  );
}

export function PlugIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <path d="M12 22v-5" />
      <path d="M9 8V2" />
      <path d="M15 8V2" />
      <path d="M18 8v5a6 6 0 0 1-12 0V8Z" />
    </svg>
  );
}

export function TerminalIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <polyline points="4 17 10 11 4 5" />
      <line x1="12" y1="19" x2="20" y2="19" />
    </svg>
  );
}

export function SidebarLeftIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="9" y1="3" x2="9" y2="21" />
    </svg>
  );
}

export function PanelBottomIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="3" y1="15" x2="21" y2="15" />
    </svg>
  );
}

export function SidebarRightIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="15" y1="3" x2="15" y2="21" />
    </svg>
  );
}

export function ChevronRightIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

export function ChevronDownIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

export function PlusIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function RefreshIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <polyline points="23 4 23 10 17 10" />
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
    </svg>
  );
}

export function FolderOpenIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />
    </svg>
  );
}

export function PlayIcon({ size = 13, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)} fill="currentColor" stroke="none">
      <polygon points="6 4 20 12 6 20 6 4" />
    </svg>
  );
}

export function StopIcon({ size = 13, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)} fill="currentColor" stroke="none">
      <rect x="6" y="6" width="12" height="12" rx="1.5" />
    </svg>
  );
}

export function CheckIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export function TrashIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  );
}

export function MaximizeIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <polyline points="18 15 12 9 6 15" />
    </svg>
  );
}

export function CloseIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

export function WarningIcon({ size = 13, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

export function ErrorCircleIcon({ size = 13, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <circle cx="12" cy="12" r="10" />
      <line x1="15" y1="9" x2="9" y2="15" />
      <line x1="9" y1="9" x2="15" y2="15" />
    </svg>
  );
}

export function RemoteIcon({ size = 13, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <polyline points="7 8 3 12 7 16" />
      <polyline points="17 8 21 12 17 16" />
    </svg>
  );
}

export function UploadIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  );
}

export function DownloadIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

export function SettingsIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}

export function SaveIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
      <polyline points="17 21 17 13 7 13 7 21" />
      <polyline points="7 3 7 8 15 8" />
    </svg>
  );
}

export interface FileBadgeSpec {
  label: string;
  className: string;
}

export function fileExtensionBadge(name: string): FileBadgeSpec {
  const lower = name.toLowerCase();
  if (lower.endsWith(".rs")) {
    return { label: "RS", className: "bg-lang-rust/15 text-lang-rust" };
  }
  if (lower.endsWith(".toml") || lower === "cargo.lock") {
    return { label: "TML", className: "bg-lang-toml/15 text-lang-toml" };
  }
  if (lower.endsWith(".ino")) {
    return { label: "INO", className: "bg-lang-ino/15 text-lang-ino" };
  }
  if (lower.endsWith(".cpp") || lower.endsWith(".cc") || lower.endsWith(".cxx")) {
    return { label: "C++", className: "bg-lang-c/15 text-lang-c" };
  }
  if (lower.endsWith(".c")) {
    return { label: "C", className: "bg-lang-c/15 text-lang-c" };
  }
  if (lower.endsWith(".h") || lower.endsWith(".hpp") || lower.endsWith(".hh")) {
    return { label: "H", className: "bg-lang-header/15 text-lang-header" };
  }
  if (lower.endsWith(".py")) {
    return { label: "PY", className: "bg-lang-py/15 text-lang-py" };
  }
  if (lower.endsWith(".svd")) {
    return { label: "SVD", className: "bg-lang-ino/15 text-lang-ino" };
  }
  if (lower.endsWith(".xml")) {
    return { label: "XML", className: "bg-lang-markup/15 text-lang-markup" };
  }
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) {
    return { label: "YML", className: "bg-lang-yaml/15 text-lang-yaml" };
  }
  if (lower.endsWith(".json")) {
    return { label: "{ }", className: "bg-lang-json/15 text-lang-json" };
  }
  if (lower.endsWith(".md")) {
    return { label: "MD", className: "bg-lang-markup/15 text-lang-markup" };
  }
  if (lower.endsWith(".sh")) {
    return { label: "SH", className: "bg-lang-sh/15 text-lang-sh" };
  }
  if (lower.endsWith(".ini") || lower.endsWith(".cfg")) {
    return { label: "INI", className: "bg-lang-config/15 text-lang-config" };
  }
  return { label: "TXT", className: "bg-lang-text/15 text-lang-text" };
}

export function VolumeIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />
    </svg>
  );
}

export function VolumeOffIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <line x1="22" y1="9" x2="16" y2="15" />
      <line x1="16" y1="9" x2="22" y2="15" />
    </svg>
  );
}

/** GitHub mark. Filled, unlike the other icons, because the mark has no stroke version. */
export function GitHubIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, { fill: "currentColor", stroke: "none", ...props })}>
      <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.26 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

export function StarIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </svg>
  );
}

export function CodeIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </svg>
  );
}

export function MoreIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)} fill="currentColor" stroke="none">
      <circle cx="5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="19" cy="12" r="1.75" />
    </svg>
  );
}

export function ShareIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...svgProps(size, props)}>
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
      <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
    </svg>
  );
}
