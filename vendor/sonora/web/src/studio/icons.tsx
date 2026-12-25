import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function StrokeIcon({
  size = 22,
  children,
  strokeWidth = 1.9,
  ...rest
}: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

function FillIcon({
  size = 22,
  children,
  ...rest
}: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const HomeIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M4.5 11.5 12 4.5l7.5 7V20H15v-6H9v6H4.5z" />
  </StrokeIcon>
);
export const LibraryIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <rect x="4" y="4" width="7" height="7" rx="1.6" />
    <rect x="13" y="4" width="7" height="7" rx="1.6" />
    <rect x="4" y="13" width="7" height="7" rx="1.6" />
    <rect x="13" y="13" width="7" height="7" rx="1.6" />
  </StrokeIcon>
);
export const SearchIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4 4" />
  </StrokeIcon>
);
export const MoreIcon = (p: IconProps) => (
  <FillIcon {...p}>
    <circle cx="6" cy="12" r="1.9" />
    <circle cx="12" cy="12" r="1.9" />
    <circle cx="18" cy="12" r="1.9" />
  </FillIcon>
);
export const PlayIcon = (p: IconProps) => (
  <FillIcon {...p}>
    <path d="M7.5 4.8v14.4c0 .6.7 1 1.2.6l11-7.2a.7.7 0 0 0 0-1.2l-11-7.2c-.5-.4-1.2 0-1.2.6z" />
  </FillIcon>
);
export const PauseIcon = (p: IconProps) => (
  <FillIcon {...p}>
    <rect x="6.5" y="5" width="3.6" height="14" rx="1.2" />
    <rect x="13.9" y="5" width="3.6" height="14" rx="1.2" />
  </FillIcon>
);
export const NextIcon = (p: IconProps) => (
  <FillIcon {...p}>
    <path d="M4 6.3v11.4c0 .6.6.9 1.1.6l8-5.7a.7.7 0 0 0 0-1.2l-8-5.7c-.5-.3-1.1 0-1.1.6zM12 6.3v11.4c0 .6.6.9 1.1.6l8-5.7a.7.7 0 0 0 0-1.2l-8-5.7c-.5-.3-1.1 0-1.1.6z" />
  </FillIcon>
);
export const StopIcon = (p: IconProps) => (
  <FillIcon {...p}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
  </FillIcon>
);
export const RadioIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M5 12a7 7 0 0 1 14 0M8 12a4 4 0 0 1 8 0" />
    <circle cx="12" cy="13" r="1.4" fill="currentColor" stroke="none" />
    <path d="M12 15v5" />
  </StrokeIcon>
);
export const PartyIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <circle cx="9" cy="8" r="3" />
    <path d="M3.5 19c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5M16 5.5a3 3 0 0 1 0 5M18 14.8c1.4.6 2.3 2 2.6 4.2" />
  </StrokeIcon>
);
export const RemoteIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <rect x="6" y="3" width="12" height="18" rx="2.5" />
    <circle cx="12" cy="14" r="3" />
    <path d="M12 7h.01" />
  </StrokeIcon>
);
export const ClockIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 8v4l2.5 2" />
  </StrokeIcon>
);
export const SettingsIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" />
  </StrokeIcon>
);
export const UserIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <circle cx="12" cy="8.5" r="3.8" />
    <path d="M4.5 20c1-3.6 3.8-5.4 7.5-5.4s6.5 1.8 7.5 5.4" />
  </StrokeIcon>
);
export const SyncIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" />
  </StrokeIcon>
);
export const BackIcon = (p: IconProps) => (
  <StrokeIcon strokeWidth={2.2} {...p}>
    <path d="m15 5-7 7 7 7" />
  </StrokeIcon>
);
export const ForwardIcon = (p: IconProps) => (
  <StrokeIcon strokeWidth={2.2} {...p}>
    <path d="m9 5 7 7-7 7" />
  </StrokeIcon>
);
export const CommandIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z" />
  </StrokeIcon>
);
export const KeyboardIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <rect x="3" y="6" width="18" height="12" rx="2.5" />
    <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
  </StrokeIcon>
);
export const LogoutIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10" />
  </StrokeIcon>
);
export const CloseIcon = (p: IconProps) => (
  <StrokeIcon strokeWidth={2.2} {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </StrokeIcon>
);
export const SparkIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />
  </StrokeIcon>
);
export const PreviousIcon = (p: IconProps) => (
  <FillIcon {...p}>
    <path d="M20 6.3v11.4c0 .6-.6.9-1.1.6l-8-5.7a.7.7 0 0 1 0-1.2l8-5.7c.5-.3 1.1 0 1.1.6zM12 6.3v11.4c0 .6-.6.9-1.1.6l-8-5.7a.7.7 0 0 1 0-1.2l8-5.7c.5-.3 1.1 0 1.1.6z" />
  </FillIcon>
);
export const ChevronDownIcon = (p: IconProps) => (
  <StrokeIcon strokeWidth={2.2} {...p}>
    <path d="m5 9 7 7 7-7" />
  </StrokeIcon>
);
export const LyricsIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M5 5h14v10H9l-4 4z" />
    <path d="M9 9h6M9 12h4" />
  </StrokeIcon>
);
export const SoundIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M6 4v7.8M6 16.2V20M12 4v1.8M12 10.2V20M18 4v5.8M18 14.2V20" />
    <circle cx="6" cy="14" r="2.2" />
    <circle cx="12" cy="8" r="2.2" />
    <circle cx="18" cy="12" r="2.2" />
  </StrokeIcon>
);
export const QueueIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M8 6h12M8 12h12M8 18h12" />
    <path d="M4 6h.01M4 12h.01M4 18h.01" strokeWidth={2.6} />
  </StrokeIcon>
);
export const ShuffleIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M4 7h3.5c4.5 0 4.5 10 9 10H20M4 17h3.5c1.6 0 2.6-1.2 3.4-2.8M13.1 9.8C13.9 8.2 14.9 7 16.5 7H20M17.5 4.5 20 7l-2.5 2.500M17.5 14.5 20 17l-2.5 2.5" />
  </StrokeIcon>
);
export const RepeatIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M5 11V9.500A2.5 2.5 0 0 1 7.5 7H19M16.5 4.5 19 7l-2.5 2.500M19 13v1.500a2.5 2.5 0 0 1-2.5 2.500H5M7.5 14.5 5 17l2.5 2.5" />
  </StrokeIcon>
);
export const DiscIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="2.2" />
  </StrokeIcon>
);
export const VolumeIcon = ({
  level = 100,
  ...p
}: IconProps & { level?: number }) => (
  <StrokeIcon {...p}>
    <path d="M4 9.500h3l4.5-3.700v12.400L7 14.500H4z" fill="currentColor" />
    {level <= 0 ? (
      <path d="m16 9.5 5 5M21 9.500l-5 5" />
    ) : (
      <>
        <path d="M15 9.300a4 4 0 0 1 0 5.4" />
        {level > 50 ? <path d="M17.7 6.700a7.7 7.7 0 0 1 0 10.6" /> : null}
      </>
    )}
  </StrokeIcon>
);
export const GripIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M5 9h14M5 15h14" />
  </StrokeIcon>
);
export const TimingIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <circle cx="12" cy="13" r="7.5" />
    <path d="M12 9v4l2.6 1.8M9.5 3h5" />
  </StrokeIcon>
);
export const SortIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M8 5v14M4.5 15.5 8 19l3.5-3.5M16 19V5M12.5 8.5 16 5l3.5 3.5" />
  </StrokeIcon>
);
export const RouteIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <circle cx="5.500" cy="18" r="2" />
    <circle cx="18.500" cy="6" r="2" />
    <path d="M7.500 17.500c5.500-.8 1-9.500 8.900-11" />
  </StrokeIcon>
);
export const TargetIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <circle cx="12" cy="12" r="5.500" />
    <path d="M12 2.800v3.700M12 17.500v3.700M2.800 12h3.700M17.500 12h3.700" />
  </StrokeIcon>
);
export const VoteIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M12 19V5.500M6 11.500l6-6.200 6 6.200" />
  </StrokeIcon>
);
export const ShareIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M12 14.500V3.500M8 7.200l4-3.900 4 3.900M7.500 11H6a1.500 1.500 0 0 0-1.500 1.500v6.500A1.500 1.500 0 0 0 6 20.500h12a1.500 1.500 0 0 0 1.500-1.500v-6.500A1.500 1.500 0 0 0 18 11h-1.500" />
  </StrokeIcon>
);
export const MicIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M12 3.500a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3zM5.500 11a6.500 6.500 0 0 0 13 0M12 17.500V21" />
  </StrokeIcon>
);
export const SunriseIcon = (p: IconProps) => (
  <StrokeIcon {...p}>
    <path d="M3 18h18M7 18a5 5 0 0 1 10 0M12 5v4M4.500 10.500l2 2M19.500 10.500l-2 2" />
  </StrokeIcon>
);
