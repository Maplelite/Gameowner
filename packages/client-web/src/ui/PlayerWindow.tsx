import type { CSSProperties, ReactNode } from 'react';
import { GameWindow } from './GameWindow.js';
import { theme } from './theme.js';

export const smallButton: CSSProperties = {
  padding: '3px 8px',
  font: `600 12px ${theme.readFont}`,
  color: theme.text,
  background: theme.field,
  border: `1px solid ${theme.edge}`,
  borderRadius: 4,
  cursor: 'pointer',
};

export const primaryButton: CSSProperties = {
  ...smallButton,
  color: theme.onAccent,
  background: theme.accent,
  border: `1px solid ${theme.accentEdge}`,
};

/** A player window (B6.12): the shared frame with the stats and skills windows' sizes. */
export function PlayerWindow(props: {
  id: string;
  title: string;
  width?: number;
  phoneWidth?: number;
  home: CSSProperties;
  onClose(): void;
  children: ReactNode;
}) {
  return (
    <GameWindow
      id={props.id}
      name={props.id}
      title={props.title}
      width={props.width ?? 300}
      phoneWidth={props.phoneWidth}
      home={props.home}
      onClose={props.onClose}
    >
      {props.children}
    </GameWindow>
  );
}
