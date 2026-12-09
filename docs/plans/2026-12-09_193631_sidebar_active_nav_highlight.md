# Sidebar Active Navigation Highlight

- **Status**: 🟢 COMPLETED
- **Created**: 2026-12-09 19:36:31
- **Updated**: 2026-12-09 19:36:31
- **Target Files**: `src/components/sidebarDesign/Main-Nav.tsx`

## Problem
`AppSidebar.tsx` computed `isActive` for navigation items and `sidebar.tsx` already styled `data-[active=true]`, but `Main-Nav.tsx` did not pass `isActive` to `SidebarMenuButton` or `SidebarMenuSubButton`. As a result, the currently selected sidebar option was not highlighted.

## Deliverables
- [x] Update `DashboardItems` prop type in `Main-Nav.tsx` from `isActive: false` to `isActive: boolean` and pass `isActive={DashboardItems.isActive}` to `SidebarMenuButton`.
- [x] Pass `isActive={items.isActive}` to `SidebarMenuButton` for both collapsible and non-collapsible `NavItems`.
- [x] Use `usePathname()` in `Main-Nav.tsx` and pass `isActive={pathname === subItems.url}` to `SidebarMenuSubButton`.
- [x] Verify with ESLint (`./node_modules/.bin/eslint src/components/sidebarDesign/Main-Nav.tsx`).
