-- 发布信息栏的表结构（Cloudflare D1 / SQLite）
--
-- 已经建好了，这份文件是留档：万一以后要重建、或想在本地库上跑一遍结构。
--
-- 重新执行：
--   wrangler d1 execute yudian-elec-jobs --remote --file tools/jobs_schema.sql
-- 或者在 Cloudflare 控制台 → Workers & Pages → D1 → yudian-elec-jobs → Console 里贴下面的 SQL。
--
-- 三个约定：
--   1. status 仍是 pending / approved / rejected 三种，但现在是"先发后删"：
--      新发布一律直接写成 approved 并展示，管理员看到违规内容再下架 / 删除；
--   2. 公开列表只查 status='approved' 且 expire_at 还没过的（expire_at 为空 = 长期有效），
--      "到期下架"靠查询时过滤实现，不需要定时任务；
--   3. 联系方式选填，存在 contact 里：填了就对外显示，留空即完全匿名。
--      secret_phone 是旧版"只给管理端看的核实手机号"遗留列，已不再写入，
--      保留它只是为了兼容历史数据。

CREATE TABLE IF NOT EXISTS jobs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT NOT NULL,              -- 信息标题
  company      TEXT,                       -- 单位 / 称呼（可留空 = 匿名发布）
  city         TEXT,                       -- 所在地区
  category     TEXT,                       -- 类型：招聘 / 求职 / 供应 / 求购 / 合作 / 二手 / 其他
  salary       TEXT,                       -- 价格 / 待遇（自由文本）
  headcount    TEXT,                       -- 数量 / 人数
  description  TEXT NOT NULL,              -- 详细说明
  contact      TEXT,                       -- 发布者选填的联系方式：填了就对外显示，留空即完全匿名
  secret_phone TEXT,                       -- 旧版核实手机号：已不再写入，保留兼容旧数据
  status       TEXT NOT NULL DEFAULT 'pending',
  publish_at   TEXT,                       -- 展示开始（发布时写入）
  expire_at    TEXT,                       -- 展示结束（为空 = 长期有效，直到被下架 / 删除）
  created_at   TEXT NOT NULL,              -- 发布时间
  ip           TEXT                        -- 发布来源，用于限流与事后追查
);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, expire_at);
CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at DESC);
