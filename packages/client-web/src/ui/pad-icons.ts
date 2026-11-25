import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Backpack,
  Check,
  ChevronsLeft,
  ChevronsRight,
  CircleDashed,
  Gauge,
  Hand,
  Mail,
  Menu,
  MessageCircle,
  Settings,
  Shirt,
  SkipBack,
  SkipForward,
  Sparkles,
  Swords,
  Target,
  Users,
  UserRound,
  ScrollText,
  Scroll,
  Heart,
  X,
  XCircle,
  Zap,
  type LucideIcon,
} from 'lucide-react';

/** The icon of each action on the Controller tab (UI icons come from lucide-react). */
const ICONS: Record<string, LucideIcon> = {
  attack: Swords,
  pickup: Hand,
  interact: MessageCircle,
  'pad.ok': Check,
  'pad.cancel': X,
  'pad.quick.l': ChevronsLeft,
  'pad.quick.r': ChevronsRight,
  menu: Menu,
  settings: Settings,
  'target.cycle': SkipForward,
  'target.cycle_back': SkipBack,
  'target.clear': XCircle,
  up: ArrowUp,
  down: ArrowDown,
  left: ArrowLeft,
  right: ArrowRight,
  inventory: Backpack,
  equipment: Shirt,
  stats: UserRound,
  skills: Sparkles,
  quests: ScrollText,
  party: Users,
  friends: Heart,
  pvp: Swords,
  mail: Mail,
  scrolls: Scroll,
  overlay: Gauge,
};

/** An action's icon: its own, the skill bar's bolt for a slot, else a plain dashed circle. */
export function actionIcon(action: string): LucideIcon {
  if (ICONS[action]) return ICONS[action];
  if (action.startsWith('hotbar.')) return Zap;
  if (action.startsWith('target.')) return Target;
  return CircleDashed;
}
