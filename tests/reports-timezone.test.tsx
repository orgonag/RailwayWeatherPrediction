// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Observations from '../src/components/Observations';
afterEach(()=>{cleanup();vi.useRealTimers();});
it('accepts report times in CST and keeps coordinates out of the entry form',()=>{
 vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));const save=vi.fn();
 render(<Observations observations={[]} onChange={save}/>);fireEvent.click(screen.getByRole('button',{name:'Add report'}));
 fireEvent.change(screen.getByLabelText('Location / landmark'),{target:{value:'Elfros crossing'}});
 fireEvent.change(screen.getByLabelText('Original source URL'),{target:{value:'https://example.org/report'}});
 fireEvent.change(screen.getByLabelText('Observed time · CST, if known'),{target:{value:'2026-10-28T05:00'}});
 fireEvent.change(screen.getByLabelText('What was observed?'),{target:{value:'Water beside the crossing.'}});
 expect(screen.queryByLabelText(/Latitude/)).toBeNull();expect(screen.queryByLabelText(/Longitude/)).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Save report'}));
 expect(new Date(save.mock.calls[0][0][0].observedAt).toISOString()).toBe('2026-10-28T11:00:00.000Z');
 expect(save.mock.calls[0][0][0].lat).toBeNull();
});
