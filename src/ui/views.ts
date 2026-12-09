import type { ReactNode } from 'react';
import { BRANCHES_HINTS, BranchesView } from './branches-view.js';
import { STAGING_HINTS, StagingView } from './staging-view.js';
import { STASHES_HINTS, StashesView } from './stashes-view.js';
import type { ViewProps } from './view.js';

export type ViewId = 'branches' | 'staging' | 'stashes';

export type ViewDefinition = {
  id: ViewId;
  /** Key that switches to the view. */
  key: string;
  title: string;
  /** Keys of the view, for the bottom line. */
  hints: string;
  component: (props: ViewProps) => ReactNode;
};

/** The views of the app, in the order of their tabs. */
export const VIEWS: readonly ViewDefinition[] = [
  {
    id: 'branches',
    key: '1',
    title: 'Branches',
    hints: BRANCHES_HINTS,
    component: BranchesView,
  },
  {
    id: 'staging',
    key: '2',
    title: 'Staging',
    hints: STAGING_HINTS,
    component: StagingView,
  },
  {
    id: 'stashes',
    key: '3',
    title: 'Stashes',
    hints: STASHES_HINTS,
    component: StashesView,
  },
];
