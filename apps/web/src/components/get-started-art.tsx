import type { ReactNode } from 'react';
import { t } from '@/lib/i18n';

/**
 * Simple pictures of each step. They use the theme colours, so they look right in light and dark mode.
 * Real screenshots can replace them later: keep the same box (16:9) and the caption stays valid.
 */
function Frame({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 320 180"
      role="presentation"
      aria-hidden
      className="h-auto w-full rounded-card border border-border bg-soft"
    >
      <rect x="12" y="12" width="296" height="156" rx="8" className="fill-surface stroke-border" />
      <circle cx="26" cy="26" r="3" className="fill-bad" />
      <circle cx="37" cy="26" r="3" className="fill-warn" />
      <circle cx="48" cy="26" r="3" className="fill-ok" />
      <line x1="12" x2="308" y1="38" y2="38" className="stroke-border" />
      {children}
    </svg>
  );
}

/** A pointing ring with a number, so the eye lands on the thing to click. */
function Mark({ x, y, n }: { x: number; y: number; n: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r="9" className="fill-primary" />
      <text
        x={x}
        y={y + 3.5}
        textAnchor="middle"
        fontSize="10"
        fontWeight="700"
        className="fill-primary-contrast"
      >
        {n}
      </text>
    </g>
  );
}

function Label({
  x,
  y,
  children,
  muted = false,
}: {
  x: number;
  y: number;
  children: string;
  muted?: boolean;
}) {
  return (
    <text x={x} y={y} fontSize="9" className={muted ? 'fill-muted' : 'fill-text'}>
      {children}
    </text>
  );
}

export function ProjectArt() {
  return (
    <Frame>
      <Label x={24} y={56}>
        {t('gs.art.projects')}
      </Label>
      <rect x="214" y="44" width="82" height="18" rx="5" className="fill-primary" />
      <text x="255" y="56" textAnchor="middle" fontSize="9" className="fill-primary-contrast">
        {t('gs.art.newProject')}
      </text>
      <Mark x={296} y={44} n={1} />
      <rect x="24" y="74" width="132" height="70" rx="6" className="fill-soft stroke-border" />
      <Label x={34} y={94}>
        {t('gs.art.shopApp')}
      </Label>
      <Label x={34} y={108} muted>
        https://shop.example.com
      </Label>
      <rect
        x="164"
        y="74"
        width="132"
        height="70"
        rx="6"
        className="fill-none stroke-border"
        strokeDasharray="4 3"
      />
      <Label x={190} y={112} muted>
        {t('gs.art.yourProject')}
      </Label>
    </Frame>
  );
}

export function TokenArt() {
  return (
    <Frame>
      <Label x={24} y={56}>
        {t('gs.art.settings')}
      </Label>
      <rect x="24" y="66" width="272" height="88" rx="6" className="fill-soft stroke-border" />
      <Label x={36} y={84}>
        {t('gs.art.connectCard')}
      </Label>
      <rect x="36" y="94" width="120" height="16" rx="4" className="fill-surface stroke-border" />
      <Label x={42} y={105} muted>
        {t('gs.art.tokenAccess')}
      </Label>
      <rect x="164" y="94" width="76" height="16" rx="5" className="fill-primary" />
      <text x="202" y="105" textAnchor="middle" fontSize="9" className="fill-primary-contrast">
        {t('gs.art.createToken')}
      </text>
      <Mark x={240} y={94} n={2} />
      <rect x="36" y="122" width="248" height="22" rx="4" className="fill-surface stroke-border" />
      <Label x={44} y={136} muted>
        ft_••••••••••••••••••••••••
      </Label>
    </Frame>
  );
}

export function ConnectArt() {
  return (
    <Frame>
      <Label x={24} y={56}>
        {t('gs.art.claudeConnectors')}
      </Label>
      <rect x="60" y="64" width="200" height="94" rx="8" className="fill-soft stroke-border" />
      <Label x={72} y={82}>
        {t('gs.art.addConnector')}
      </Label>
      <Label x={72} y={98} muted>
        {t('gs.art.connectorName')}
      </Label>
      <rect x="72" y="102" width="176" height="14" rx="3" className="fill-surface stroke-border" />
      <Label x={78} y={112}>
        FlowTest
      </Label>
      <Label x={72} y={128} muted>
        {t('gs.art.connectorAddress')}
      </Label>
      <rect x="72" y="132" width="176" height="14" rx="3" className="fill-surface stroke-border" />
      <Label x={78} y={142} muted>
        https://…/api/v1/mcp
      </Label>
      <Mark x={248} y={132} n={3} />
    </Frame>
  );
}

export function PromptArt() {
  return (
    <Frame>
      <rect x="96" y="48" width="200" height="34" rx="8" className="fill-primary" />
      <text x="106" y="63" fontSize="9" className="fill-primary-contrast">
        {t('gs.art.userLine1')}
      </text>
      <text x="106" y="75" fontSize="9" className="fill-primary-contrast">
        {t('gs.art.userLine2')}
      </text>
      <rect x="24" y="92" width="190" height="34" rx="8" className="fill-soft stroke-border" />
      <Label x={34} y={107}>
        {t('gs.art.claudeLine1')}
      </Label>
      <text x="34" y="119" fontSize="9" className="fill-ok">
        {t('gs.art.claudeLine2')}
      </text>
      <rect x="24" y="136" width="52" height="18" rx="5" className="fill-surface stroke-border" />
      <Label x={36} y={148}>
        {t('gs.art.run')}
      </Label>
      <Mark x={76} y={136} n={4} />
    </Frame>
  );
}
