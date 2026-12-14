import React, { useState } from 'react';
import Orb from './Orb';
import { tapFeel } from '../native/feel';

// The Guide's orb where it lives (Dec 2026, Round 1): in the sidebar on a
// computer, in the page header on a phone. It swirls a little faster when you
// point at it. Opening the Guide sends the orb on its way: on a computer it
// flies into the Guide panel, on a phone it shrinks away and pops back up in
// the sheet (HubGuide.jsx does the travelling). data-guide-orb marks the orb's
// home so HubGuide knows where to fly from and back to.
//
// With children (a label) it's a whole sidebar row; without, just the orb.
export default function GuideOrbButton({ size = 40, label = 'Hub Guide', style, children }) {
  const [mood, setMood] = useState('idle');
  return (
    <button
      type="button"
      className={children ? 'hub-guide-row' : 'hub-guide-btn'}
      style={children ? style : { width: size, height: size, ...style }}
      onClick={() => { tapFeel(); window.dispatchEvent(new Event('hub:guide-toggle')); }}
      onMouseEnter={() => setMood('listen')}
      onMouseLeave={() => setMood('idle')}
      aria-label={label + ' (Command K)'}
      title={label + '  ⌘K'}
    >
      <span className="hub-guide-orb" data-guide-orb="" style={{ width: size, height: size }}>
        <Orb size={size} mood={mood} stir />
      </span>
      {children}
    </button>
  );
}
