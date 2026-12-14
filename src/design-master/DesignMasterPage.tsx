import { useState, useCallback } from 'react';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import {
  SideNav,
  SideNavSection,
  SideNavItem,
} from '@astryxdesign/core/SideNav';
import { Badge } from '@astryxdesign/core/Badge';
import {
  Palette,
  FilePlus2,
  FileCheck2,
  GitMerge,
} from 'lucide-react';

import {
  INITIAL_DESIGN_RECORDS,
  INITIAL_MAPPING_ITEMS,
} from './sampleData';
import type {
  DesignApprovalStatus,
  DesignMappingItem,
  DesignMasterRecord,
  DesignSubMenu,
} from './types';
import { DesignNewPage } from './components/DesignNewPage';
import { DesignApprovalPage } from './components/DesignApprovalPage';
import { DesignMappingPage } from './components/DesignMappingPage';

export function DesignMasterPage() {
  const [activeSubMenu, setActiveSubMenu] = useState<DesignSubMenu>('new');
  const [records, setRecords] = useState<DesignMasterRecord[]>(
    INITIAL_DESIGN_RECORDS
  );
  const [mappings, setMappings] = useState<DesignMappingItem[]>(
    INITIAL_MAPPING_ITEMS
  );

  const handleSaveDesignRecord = useCallback((record: DesignMasterRecord) => {
    setRecords((prev) => [record, ...prev]);
  }, []);

  const handleChangeApprovalStatus = useCallback(
    (id: string, status: DesignApprovalStatus) => {
      setRecords((prev) =>
        prev.map((r) => (r.id === id ? { ...r, status } : r))
      );
    },
    []
  );

  const handleAddMapping = useCallback((mapping: DesignMappingItem) => {
    setMappings((prev) => [mapping, ...prev]);
  }, []);

  const handleToggleMappingActive = useCallback(
    (id: string, isActive: boolean) => {
      setMappings((prev) =>
        prev.map((m) => (m.id === id ? { ...m, isActive } : m))
      );
    },
    []
  );

  const handleDeleteMapping = useCallback((id: string) => {
    setMappings((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const pendingCount = records.filter((r) => r.status === '결재대기').length;

  return (
    <Layout
      defaultHasDividers
      start={
        <SideNav
          collapsible
          resizable={{ defaultWidth: 210, minWidth: 175, maxWidth: 280 }}
        >
          <SideNavSection title="기준정보 메뉴">
            <SideNavItem
              label="디자인"
              icon={<Palette size={15} />}
              collapsible={{ defaultIsCollapsed: false }}
            >
              <SideNavItem
                label="신규"
                icon={<FilePlus2 size={14} />}
                isSelected={activeSubMenu === 'new'}
                onClick={() => setActiveSubMenu('new')}
              />
              <SideNavItem
                label="조회·결재"
                icon={<FileCheck2 size={14} />}
                isSelected={activeSubMenu === 'review-approval'}
                onClick={() => setActiveSubMenu('review-approval')}
                endContent={
                  pendingCount > 0 ? (
                    <Badge variant="blue" label={`${pendingCount}`} />
                  ) : undefined
                }
              />
              <SideNavItem
                label="매핑"
                icon={<GitMerge size={14} />}
                isSelected={activeSubMenu === 'mapping'}
                onClick={() => setActiveSubMenu('mapping')}
                endContent={
                  <Badge variant="neutral" label={`${mappings.length}`} />
                }
              />
            </SideNavItem>
          </SideNavSection>
        </SideNav>
      }
      content={
        <LayoutContent padding={0}>
          {activeSubMenu === 'new' && (
            <DesignNewPage onSaveDesignRecord={handleSaveDesignRecord} />
          )}
          {activeSubMenu === 'review-approval' && (
            <DesignApprovalPage
              records={records}
              onChangeStatus={handleChangeApprovalStatus}
            />
          )}
          {activeSubMenu === 'mapping' && (
            <DesignMappingPage
              records={records}
              mappings={mappings}
              onAddMapping={handleAddMapping}
              onToggleMappingActive={handleToggleMappingActive}
              onDeleteMapping={handleDeleteMapping}
            />
          )}
        </LayoutContent>
      }
    />
  );
}
