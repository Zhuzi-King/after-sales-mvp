"use client";

import { useActionState, useState, type ChangeEvent } from "react";
import type { PublicReportFormField } from "@/modules/work-orders/public-report";
import { validatePublicReport } from "./actions";
import { INITIAL_PUBLIC_REPORT_FORM_STATE } from "./form-state";

type ReportFormValues = Record<PublicReportFormField, string>;

const INITIAL_VALUES: ReportFormValues = {
  contactName: "",
  contactPhone: "",
  storeName: "",
  serviceAddress: "",
  serialNo: "",
  productSeries: "",
  faultDescription: "",
  expectedVisitAt: "",
};

export function ReportForm() {
  const [state, formAction, pending] = useActionState(validatePublicReport, INITIAL_PUBLIC_REPORT_FORM_STATE);
  const [values, setValues] = useState<ReportFormValues>(INITIAL_VALUES);
  const errors = state.fieldErrors;

  function handleChange(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const field = event.target.name as PublicReportFormField;
    const value = event.target.value;
    setValues((previous) => ({ ...previous, [field]: value }));
  }

  return (
    <form className="report-form" action={formAction} aria-label="自助收银机维修报修表单">
      <div className="report-fixed-type">
        <span className="report-fixed-label">工单类型</span>
        <strong>维修工单</strong>
        <span className="report-fixed-note">由系统固定，无需选择，也不能提交其他类型</span>
      </div>

      <label className="report-field">
        <span>联系人<span className="report-required" aria-hidden="true">*</span></span>
        <input
          name="contactName"
          value={values.contactName}
          onChange={handleChange}
          required
          maxLength={50}
          autoComplete="name"
          placeholder="请输入现场联系人姓名"
          aria-invalid={Boolean(errors.contactName)}
          aria-describedby={errors.contactName ? "report-contactName-error" : undefined}
        />
        {errors.contactName ? <span className="report-field-error" id="report-contactName-error">{errors.contactName}</span> : null}
      </label>

      <label className="report-field">
        <span>联系电话<span className="report-required" aria-hidden="true">*</span></span>
        <input
          name="contactPhone"
          value={values.contactPhone}
          onChange={handleChange}
          type="tel"
          inputMode="tel"
          required
          maxLength={32}
          autoComplete="tel"
          placeholder="请输入可联系到现场的电话"
          aria-invalid={Boolean(errors.contactPhone)}
          aria-describedby={errors.contactPhone ? "report-contactPhone-error" : undefined}
        />
        {errors.contactPhone ? <span className="report-field-error" id="report-contactPhone-error">{errors.contactPhone}</span> : null}
      </label>

      <label className="report-field">
        <span>门店名称<span className="report-required" aria-hidden="true">*</span></span>
        <input
          name="storeName"
          value={values.storeName}
          onChange={handleChange}
          required
          maxLength={100}
          autoComplete="organization"
          placeholder="请输入门店名称"
          aria-invalid={Boolean(errors.storeName)}
          aria-describedby={errors.storeName ? "report-storeName-error" : undefined}
        />
        {errors.storeName ? <span className="report-field-error" id="report-storeName-error">{errors.storeName}</span> : null}
      </label>

      <label className="report-field">
        <span>服务地址<span className="report-required" aria-hidden="true">*</span></span>
        <input
          name="serviceAddress"
          value={values.serviceAddress}
          onChange={handleChange}
          required
          maxLength={200}
          autoComplete="street-address"
          placeholder="请输入门店地址或现场服务地址"
          aria-invalid={Boolean(errors.serviceAddress)}
          aria-describedby={errors.serviceAddress ? "report-serviceAddress-error" : undefined}
        />
        {errors.serviceAddress ? <span className="report-field-error" id="report-serviceAddress-error">{errors.serviceAddress}</span> : null}
      </label>

      <label className="report-field">
        <span>设备 SN<span className="report-required" aria-hidden="true">*</span></span>
        <input
          name="serialNo"
          value={values.serialNo}
          onChange={handleChange}
          required
          maxLength={100}
          autoComplete="off"
          placeholder="请查看设备机身标签上的序列号 SN"
          aria-invalid={Boolean(errors.serialNo)}
          aria-describedby={errors.serialNo ? "report-serialNo-error" : "report-serialNo-hint"}
        />
        {errors.serialNo ? (
          <span className="report-field-error" id="report-serialNo-error">{errors.serialNo}</span>
        ) : (
          <span className="report-field-hint" id="report-serialNo-hint">请按设备标签原样填写，不要包含空格。</span>
        )}
      </label>

      <label className="report-field">
        <span>产品系列<span className="report-optional">（可选）</span></span>
        <input
          name="productSeries"
          value={values.productSeries}
          onChange={handleChange}
          maxLength={100}
          autoComplete="off"
          placeholder="不清楚可不填，客服会协助补齐"
          aria-invalid={Boolean(errors.productSeries)}
          aria-describedby={errors.productSeries ? "report-productSeries-error" : undefined}
        />
        {errors.productSeries ? <span className="report-field-error" id="report-productSeries-error">{errors.productSeries}</span> : null}
      </label>

      <label className="report-field report-field-wide">
        <span>故障描述<span className="report-required" aria-hidden="true">*</span></span>
        <textarea
          name="faultDescription"
          value={values.faultDescription}
          onChange={handleChange}
          required
          rows={5}
          maxLength={2000}
          placeholder="请描述故障现象、出现条件和已尝试的处理方式"
          aria-invalid={Boolean(errors.faultDescription)}
          aria-describedby={errors.faultDescription ? "report-faultDescription-error" : undefined}
        />
        {errors.faultDescription ? <span className="report-field-error" id="report-faultDescription-error">{errors.faultDescription}</span> : null}
      </label>

      <label className="report-field report-field-wide">
        <span>期望上门时间<span className="report-optional">（可选）</span></span>
        <input
          name="expectedVisitAt"
          value={values.expectedVisitAt}
          onChange={handleChange}
          type="datetime-local"
          aria-invalid={Boolean(errors.expectedVisitAt)}
          aria-describedby={errors.expectedVisitAt ? "report-expectedVisitAt-error" : "report-expectedVisitAt-hint"}
        />
        {errors.expectedVisitAt ? (
          <span className="report-field-error" id="report-expectedVisitAt-error">{errors.expectedVisitAt}</span>
        ) : (
          <span className="report-field-hint" id="report-expectedVisitAt-hint">如暂未确定可留空，由客服与您沟通确认。</span>
        )}
      </label>

      <fieldset className="report-photo-field report-field-wide">
        <legend>现场照片<span className="report-optional">（可选）</span></legend>
        <input
          name="photos"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          disabled
          aria-describedby="report-photo-hint"
        />
        <span className="report-field-hint" id="report-photo-hint">
          照片为可选项。公开附件上传将在任务 T2.4 接入，本阶段暂不支持选择文件，也不影响提交校验。
        </span>
      </fieldset>

      <p className="report-stage-note">
        当前阶段会校验表单信息，暂不生成报修单；正式匿名建单与提交将在后续任务接入。
      </p>

      {state.message ? (
        <p
          className={`report-form-message ${state.status === "validated" ? "is-validated" : "is-error"}`}
          role={state.status === "validated" ? "status" : "alert"}
        >
          {state.message}
        </p>
      ) : null}

      <div className="report-form-actions">
        <button className="report-submit" type="submit" disabled={pending}>
          {pending ? "校验中..." : "提交前校验"}
        </button>
        <span className="report-field-hint">带 <span className="report-required" aria-hidden="true">*</span> 的项目为必填项。</span>
      </div>
    </form>
  );
}
