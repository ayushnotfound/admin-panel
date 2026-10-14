// Numbers for the 4 stat cards on the Dashboard.
// `change` = % difference compared with last month (negative = went down).
// "Total users" = how many users DummyJSON has (a fixed number for now).
export const stats = [
  { id: 'users', label: 'Total users', value: 208, change: 12.5, format: 'number', icon: '👥' },
  { id: 'sales', label: 'Sales', value: 3560, change: 8.2, format: 'number', icon: '🛒' },
  { id: 'revenue', label: 'Revenue', value: 48920, change: -3.1, format: 'currency', icon: '💰' },
  { id: 'orders', label: 'Orders', value: 892, change: 4.7, format: 'number', icon: '📦' },
]

// Monthly sales for the charts (last 12 months).
// sales   = number of items sold  → Bar chart
// revenue = money earned in $     → Line chart
export const monthlySales = [
  { month: 'Jan', sales: 2400, revenue: 31200 },
  { month: 'Feb', sales: 2150, revenue: 28900 },
  { month: 'Mar', sales: 2780, revenue: 35400 },
  { month: 'Apr', sales: 3020, revenue: 38100 },
  { month: 'May', sales: 2890, revenue: 36700 },
  { month: 'Jun', sales: 3310, revenue: 42300 },
  { month: 'Jul', sales: 3540, revenue: 45800 },
  { month: 'Aug', sales: 3280, revenue: 43100 },
  { month: 'Sep', sales: 3650, revenue: 47600 },
  { month: 'Oct', sales: 3890, revenue: 51200 },
  { month: 'Nov', sales: 4210, revenue: 54900 },
  { month: 'Dec', sales: 3560, revenue: 48920 },
]
