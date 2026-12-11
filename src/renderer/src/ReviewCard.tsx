// A yoji Agent proposal you review in the document itself, as its chat card: how many edits to which document and
// where the review stands (waiting, partly applied, applied or rejected). Pressing it opens the document at the first
// hunk, opening the document first when it isn't open. The edits themselves are shown in the page (proposalDiff.ts).
import type { ReactElement } from 'react';
import { requestReviewFocus, reviewFace, type AgentCard, type AgentMessage } from '../../shared/agentClient';
import { useT } from '../../shared/i18n/react';
import { DocumentIcon, I } from './icons';
import { openTab } from './Tabs';
import './ReviewCard.css';

export function ReviewCard({ message, card }: { message: AgentMessage; card: AgentCard }): ReactElement {
  const t = useT();
  const face = reviewFace(card), waiting = card.state === 'proposed';
  const open = () => {
    if (!face.doc) return;
    requestReviewFocus(face.doc, message._id, card.id);
    openTab({ kind: 'document', id: face.doc });
  };
  return (
    <div className={'ya-card ya-rv ' + card.state + ' ' + face.state} data-review={card.id}>
      <div className="ya-ch">
        <span className={face.state === 'applied' ? 'ok' : 'ic'}>{face.state === 'applied' ? I.check : <DocumentIcon />}</span>
        <button type="button" className="ttl" onClick={open} disabled={!face.doc}>{face.title}</button>
        <span className="brief">{face.status}</span>
        <span className="sp" />
        <button type="button" className={'ya-btn ' + (waiting ? 'acc' : '')} onClick={open} disabled={!face.doc}>{waiting ? t('agents.review.review') : t('agents.review.open')}</button>
      </div>
      {card.error ? <div className="ya-err">{card.error}</div> : null}
    </div>
  );
}
