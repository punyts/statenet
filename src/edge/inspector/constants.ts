import { SEED_OWNERS } from '../../seed.js';

/**
 * The workspace of Magnetic's own page-driven apps (the default editor, the sign-in and link pages). No account has
 * this id (accounts get random ones), so no person signs in to it and none of its apps is served at `/apps`
 */
export const SYSTEM_USER_ID = '00000000-0000-4000-8000-000000000000';

/**
 * The workspace of the admins' drafts of Magnetic's own pages (docs/design/magnetic-editable.md): only admins reach its
 * apps, in the editor. No account has this id either
 */
export const PAGES_WORKSPACE_ID = '00000000-0000-4000-8000-000000000001';

/** The most operations one node write of the editor holds: what `ui_nodes_write` takes (stateui-mcp `MAX_OPERATIONS_PER_WRITE`) */
export const MAX_NODE_OPERATIONS = 50;

/** The categories of the component library, as the editor's Add tab offers them */
export const COMPONENT_CATEGORIES = ['layout', 'navigation', 'forms', 'data', 'feedback', 'overlays', 'content', 'conversation', 'graphics'] as const;

/**
 * The workspaces of the seed owners (docs/design/statenet-seed.md, "Seeds"): the demo apps (owner 2), the component
 * showcase (owner 3), the pattern library (owner 4), the theme org (owner 5), the shapes org (owner 6), the images org
 * (owner 8) and the scene org (owner 9), each installed from its seed at start. A person's own workspace starts with
 * copies of the demo apps and the showcase; the library and the orgs are read, never copied
 */
export const DEMO_WORKSPACE_ID = '00000000-0000-4000-8000-000000000002';
export const SHOWCASE_WORKSPACE_ID = '00000000-0000-4000-8000-000000000003';
export const LIBRARY_WORKSPACE_ID = '00000000-0000-4000-8000-000000000004';
export const THEMES_WORKSPACE_ID = '00000000-0000-4000-8000-000000000005';
export const SHAPES_WORKSPACE_ID = '00000000-0000-4000-8000-000000000006';
export const ICONS_WORKSPACE_ID = '00000000-0000-4000-8000-000000000007';
export const IMAGES_WORKSPACE_ID = '00000000-0000-4000-8000-000000000008';
export const SCENE_WORKSPACE_ID = '00000000-0000-4000-8000-000000000009';

/** An owner of the edge that is nobody's account: its id (also its workspace), its name and its owner number */
export interface SystemOwner {
    readonly id: string;
    readonly name: string;
    readonly number: number;
}

/**
 * Every owner that is nobody's account, the same numbers on every database: the system owner 1, the seed owners
 * (statenet's `SEED_OWNERS`, 1 to 99 are kept for seeds) and Magnetic's pages at 100. A backend makes sure each one
 * is known at start, so a new seed owner needs no change to a database
 */
export const SYSTEM_OWNERS: readonly SystemOwner[] = Object.freeze([
    { id: SYSTEM_USER_ID, name: 'Magnetic', number: Number(SEED_OWNERS.system) },
    { id: DEMO_WORKSPACE_ID, name: 'Demo', number: Number(SEED_OWNERS.demo) },
    { id: SHOWCASE_WORKSPACE_ID, name: 'Showcase', number: Number(SEED_OWNERS.showcase) },
    { id: LIBRARY_WORKSPACE_ID, name: 'Library', number: Number(SEED_OWNERS.library) },
    { id: THEMES_WORKSPACE_ID, name: 'Themes', number: Number(SEED_OWNERS.themes) },
    { id: SHAPES_WORKSPACE_ID, name: 'Shapes', number: Number(SEED_OWNERS.shapes) },
    { id: ICONS_WORKSPACE_ID, name: 'Icons', number: Number(SEED_OWNERS.icons) },
    { id: IMAGES_WORKSPACE_ID, name: 'Images', number: Number(SEED_OWNERS.images) },
    { id: SCENE_WORKSPACE_ID, name: 'Scene', number: Number(SEED_OWNERS.scene) },
    { id: PAGES_WORKSPACE_ID, name: 'Magnetic pages', number: 100 }
]);

/**
 * A random (version 4) UUID: the id of an app made in a workspace, which no other workspace has. A starter app has the
 * same id in every workspace it is installed in (stateui-mcp `starterId`), so it is never shared or moved to an org
 */
const MADE_APP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Whether an app id is one made in a workspace (a random UUID) rather than a starter's */
export function isMadeAppId(id: string): boolean {
    return MADE_APP_ID.test(id);
}
