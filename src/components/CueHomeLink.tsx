import { modeHref } from '../roleNavigation';
import './cueHomeLink.css';

export default function CueHomeLink() {
  return <a className="cue-home-link" href={modeHref() + '#choose'} aria-label="Cue: choose student or teacher mode" title="Choose student or teacher mode">Cue</a>;
}
