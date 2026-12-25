/* First visit to the loopback simulator only. */
(function () {
  if (localStorage.getItem('roxy_customers') !== null) return;
  const { demoCustomer, demoItems } = JSON.parse(document.getElementById('orderCheckout').textContent);
  localStorage.setItem('roxy_customers', JSON.stringify({
    currentId: demoCustomer.id,
    customers: [demoCustomer]
  }));
  localStorage.setItem('roxy_selected', JSON.stringify(demoItems.map(item => item.sku)));
  localStorage.setItem('roxy_quantities', JSON.stringify(Object.fromEntries(demoItems.map(item => [item.sku, item.quantity]))));
  localStorage.setItem('roxy_units', JSON.stringify(Object.fromEntries(demoItems.map(item => [item.sku, item.unit]))));
})();
