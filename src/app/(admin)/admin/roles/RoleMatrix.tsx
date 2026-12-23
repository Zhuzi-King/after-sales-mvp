"use client";

import { Table, Tag, type TableProps } from "antd";

export type RoleMatrixRow = {
  key: string;
  permission: string;
  admin: boolean;
  service: boolean;
  technician: boolean;
  warehouse: boolean;
};

const columns: TableProps<RoleMatrixRow>["columns"] = [
  { title: "固定能力", dataIndex: "permission", key: "permission" },
  {
    title: "管理员",
    dataIndex: "admin",
    key: "admin",
    render: (allowed: boolean) => allowed ? <Tag color="success">允许</Tag> : <span className="muted">—</span>,
  },
  {
    title: "客服",
    dataIndex: "service",
    key: "service",
    render: (allowed: boolean) => allowed ? <Tag color="success">允许</Tag> : <span className="muted">—</span>,
  },
  {
    title: "维修人员",
    dataIndex: "technician",
    key: "technician",
    render: (allowed: boolean) => allowed ? <Tag color="success">允许</Tag> : <span className="muted">—</span>,
  },
  {
    title: "库管",
    dataIndex: "warehouse",
    key: "warehouse",
    render: (allowed: boolean) => allowed ? <Tag color="success">允许</Tag> : <span className="muted">—</span>,
  },
];

export function RoleMatrix({ rows }: { rows: RoleMatrixRow[] }) {
  return (
    <Table<RoleMatrixRow>
      className="role-matrix"
      rowKey="key"
      columns={columns}
      dataSource={rows}
      pagination={false}
      size="small"
      scroll={{ x: 760 }}
    />
  );
}
