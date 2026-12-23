import { requireBackendPage } from "@/modules/auth/page-guards";
import { listCustomerOptions, listCustomers, listStores } from "@/modules/customers/service";
import { CustomersClient } from "./CustomersClient";

export default async function CustomersPage() {
  await requireBackendPage("customer-device:manage");
  const [customerResult, storeResult, optionResult] = await Promise.all([
    listCustomers({ pageSize: 20 }),
    listStores({ pageSize: 20 }),
    listCustomerOptions({ includeDisabled: true, limit: 200 }),
  ]);

  return (
    <div className="content-stack">
      <section className="page-heading">
        <span className="eyebrow">客服中心</span>
        <h1>客户与门店</h1>
        <p>维护基础客户和门店档案。停用记录仍保留历史，不会提供物理删除；维修人员不能浏览客户或门店档案。</p>
      </section>
      <CustomersClient
        initialCustomers={{
          customers: customerResult.customers.map((customer) => ({
            id: customer.id,
            customerCode: customer.customerCode,
            name: customer.name,
            contactName: customer.contactName,
            contactPhone: customer.contactPhone,
            status: customer.status,
            notes: customer.notes,
          })),
          total: customerResult.total,
          page: customerResult.page,
          pageSize: customerResult.pageSize,
        }}
        initialStores={{
          stores: storeResult.stores.map((store) => ({
            id: store.id,
            customerId: store.customerId,
            customer: store.customer,
            storeCode: store.storeCode,
            name: store.name,
            address: store.address,
            contactName: store.contactName,
            contactPhone: store.contactPhone,
            status: store.status,
          })),
          total: storeResult.total,
          page: storeResult.page,
          pageSize: storeResult.pageSize,
        }}
        initialCustomerOptions={optionResult.customers}
      />
    </div>
  );
}
