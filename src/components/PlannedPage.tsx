type PlannedPageProps = {
  label: string;
  description: string;
  task: string;
};

export function PlannedPage({ label, description, task }: PlannedPageProps) {
  return (
    <section className="placeholder-panel" data-testid="planned-page">
      <span className="eyebrow">基础页面骨架</span>
      <h1>{label}</h1>
      <p>{description}</p>
      <div className="placeholder-note">
        <strong>业务功能尚未开放</strong>
        <p>此页面只用于确认布局、导航和角色范围；真实数据与操作将在任务 {task} 中按冻结基线实现。</p>
      </div>
    </section>
  );
}
