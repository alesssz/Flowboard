// Who else is here, as overlapping avatars, the names in a tooltip and for screen readers: in the board's
// header for those on the board, in a card's dialog for those with the card open.
import type { Member, PresentMember } from '@flowboard/shared';
import { Tooltip } from '../Tooltip.tsx';
import { Avatar } from './Avatar.tsx';
import './Presence.css';

/** Avatars shown before "+N". */
const MAX_SHOWN = 4;

interface PresenceProps {
  /** The board's members, which give the present ones their names and colours. */
  members: Member[];
  /** As the server tells it; the user is left out. */
  present: PresentMember[];
  /** What the names follow for screen readers: "Also on this board". */
  label: string;
  /** Lines the tooltip up with the avatars' end, near a right-hand edge. */
  alignEnd?: boolean;
}

export function Presence({ members, present, label, alignEnd = false }: PresenceProps) {
  // A member who joined since the board was read has no name yet: shown once it is read again.
  const others = present.filter((one) => !one.you).flatMap((one) => members.find((member) => member.id === one.memberId) ?? []);
  if (others.length === 0) return null;
  const names = others.map((member) => member.name).join(', ');
  const hidden = others.length - MAX_SHOWN;

  return (
    <p className="presence">
      <span className="presence__avatars" aria-hidden="true">
        {others.slice(0, MAX_SHOWN).map((member) => (
          <span key={member.id} className="presence__avatar">
            <Avatar member={member} size="medium" />
          </span>
        ))}
        {hidden > 0 && <span className="presence__more">+{hidden}</span>}
      </span>
      <span className="visually-hidden">
        {label}: {names}
      </span>
      <Tooltip text={names} align={alignEnd ? 'end' : 'start'} />
    </p>
  );
}
