-- 招聘信息栏的表结构（Cloudflare D1 / SQLite）
--
-- 已经建好了，这份文件是留档：万一以后要重建、或想在本地库上跑一遍结构。
--
-- 重新执行：
--   wrangler d1 execute yudian-elec-jobs --remote --file tools/jobs_schema.sql
-- 或者在 Cloudflare 控制台 → Workers & Pages → D1 → yudian-elec-jobs → Console 里贴下面的 SQL。
--
-- 三个约定：
--   1. status 只有 pending / approved / rejected 三种，新投稿一律 pending；
--   2. 公开列表只查 status='approved' 且 expire_at 还没过的，
--      "到期下架"靠查询时过滤实现，不需要定时任务；
--   3. secret_phone 是投稿人留的核实手机号，只给管理端看，任何公开接口都不返回。

CREATE TABLE IF NOT EXISTS jobs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT NOT NULL,              -- 职位名称
  company      TEXT,                       -- 招聘单位（可留空 = 匿名发布）
  city         TEXT,                       -- 工作地点
  category     TEXT,                       -- 岗位类别：设计 / 预算 / 成套 / 施工 / 运维 / 销售 / 其他
  salary       TEXT,                       -- 薪资范围（自由文本）
  headcount    TEXT,                       -- 招聘人数
  description  TEXT NOT NULL,              -- 岗位职责与要求
  contact      TEXT,                       -- 投稿人的联系方式：只给管理端看，不对外展示
  secret_phone TEXT,                       -- 仅供核实的手机号，不对外
  status       TEXT NOT NULL DEFAULT 'pending',
  publish_at   TEXT,                       -- 展示开始（审核通过时写入）
  expire_at    TEXT,                       -- 展示结束（默认通过后 30 天）
  created_at   TEXT NOT NULL,              -- 投稿时间
  ip           TEXT                        -- 投稿来源，用于限流与事后追查
);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, expire_at);
CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at DESC);
