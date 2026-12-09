/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Localization scaffolding for English, ChiShona, and isiNdebele
 * ARB-style structure for Comfort Pocket Ledger
 */

import { SupportedLanguage } from '../types';

export interface Translations {
  appName: string;
  tagline: string;
  today: string;
  yesterday: string;
  recordSale: string;
  recordExpense: string;
  totalSales: string;
  totalExpenses: string;
  netProfit: string;
  netLoss: string;
  todayTransactions: string;
  noTransactionsToday: string;
  noTransactionsRecorded: string;
  cash: string;
  ecocash: string;
  onCredit: string;
  paymentMethod: string;
  category: string;
  description: string;
  descriptionOptional: string;
  amount: string;
  save: string;
  cancel: string;
  delete: string;
  edit: string;
  confirmDelete: string;
  debtors: string;
  debtor: string;
  outstandingCredit: string;
  recordPayment: string;
  paymentHistory: string;
  currentBalance: string;
  whoOwesYou: string;
  searchDebtor: string;
  addNewDebtor: string;
  debtorName: string;
  phoneNumberOptional: string;
  noDebtorsFound: string;
  weeklyMonthlySummary: string;
  summary: string;
  thisWeek: string;
  thisMonth: string;
  last7Days: string;
  last30Days: string;
  customRange: string;
  profit: string;
  loss: string;
  totalCreditOwed: string;
  stockTracker: string;
  stock: string;
  addItem: string;
  quantityOnHand: string;
  unit: string;
  lastRestocked: string;
  settings: string;
  businessProfile: string;
  businessName: string;
  ownerName: string;
  businessAddress: string;
  businessCity: string;
  ownerPhone: string;
  downloadReceipt: string;
  pinLock: string;
  pinLockDescription: string;
  language: string;
  exportData: string;
  exportDataDescription: string;
  exportCsv: string;
  exportJson: string;
  seedSampleData: string;
  seedDataDescription: string;
  clearAllData: string;
  quickTags: string;
  enterPin: string;
  setNewPin: string;
  pinIncorrect: string;
  unlockApp: string;
  backupSuccess: string;
  offlineNotice: string;
  remindViaSms: string;
  repaymentSuccess: string;
  scanBarcode: string;
  scanToSell: string;
  barcode: string;
  barcodeScanner: string;
  scanPrompt: string;
  productFound: string;
  productNotFound: string;
  autoRestock: string;
  restockQuantity: string;
  costPrice: string;
  sellingPrice: string;
  currentStock: string;
  newStockTotal: string;
  lowStockThreshold: string;
  lowStock: string;
  outOfStock: string;
  needsRestock: string;
  healthyStock: string;
  stockSuggestions: string;
  noStockPrompt: string;
  endOfDayLog: string;
  endOfDayPrompt: string;
  downloadTodaysTransactions: string;
  downloadTodaysCsv: string;
  downloadTodaysJson: string;
  backupAndExportSection: string;
  lowStockAlertTitle: string;
  lowStockAlertDesc: string;
  restockNow: string;
  viewStockTracker: string;
  dailySalesLogs: string;
  fullDatabaseBackup: string;
  itemsInSale: string;
  receiptPreview: string;
  printReceipt: string;
  addItemToSale: string;
  qty: string;
  unitPrice: string;
  debtRepayment: string;
  collectedSales: string;
  creditExtended: string;
  // Multi-Tenant, RBAC, Invoices & Sync Keys
  signInTitle: string;
  createBusinessTitle: string;
  workspaceCodeOrName: string;
  username: string;
  pinLabel: string;
  signInButton: string;
  createBusinessButton: string;
  changeSecretPinTitle: string;
  changeSecretPinSubtitle: string;
  roleAdmin: string;
  roleSupervisor: string;
  roleSalesRep: string;
  invoicesAndQuotes: string;
  createInvoice: string;
  createQuotation: string;
  convertToInvoice: string;
  markPaidAsSale: string;
  reverseSale: string;
  requestEdit: string;
  pendingApprovals: string;
  approve: string;
  reject: string;
  staffManagement: string;
  addStaffMember: string;
  compileStaffReports: string;
  downloadMyReport: string;
  syncNow: string;
  logoutSwitchUser: string;
  reports: string;
  notifications: string;
  companyLogo: string;
  businessEmail: string;
  viewOnlyInventory: string;
  staffRoster: string;
  downloadPdf: string;
  noNotifications: string;
  customers: string;
  summaryAndReports: string;
  expectedRepaymentDate: string;
  remindWhatsapp: string;
  remindSms: string;
  deleteWorkspace: string;
  termsOfUse: string;
  privacyPolicy: string;
}

export const translations: Record<SupportedLanguage, Translations> = {
  en: {
    appName: 'Comfort Pocket Ledger',
    tagline: 'Offline Bookkeeper & Multi-Staff POS',
    today: 'Today',
    yesterday: 'Yesterday',
    recordSale: '+ Record Sale',
    recordExpense: '+ Record Expense',
    totalSales: 'Total Sales',
    totalExpenses: 'Total Expenses',
    netProfit: "Today's Profit",
    netLoss: "Today's Loss",
    todayTransactions: "Today's Transactions",
    noTransactionsToday: 'No transactions recorded for today yet.',
    noTransactionsRecorded: 'No transactions found.',
    cash: 'Cash (USD)',
    ecocash: 'EcoCash',
    onCredit: 'On Credit',
    paymentMethod: 'Payment Method',
    category: 'Expense Category',
    description: 'Item / Note',
    descriptionOptional: 'What did you sell? (Optional)',
    amount: 'Amount',
    save: 'Save',
    cancel: 'Cancel',
    delete: 'Delete',
    edit: 'Edit',
    confirmDelete: 'Are you sure you want to delete this record?',
    debtors: 'Customers',
    debtor: 'Customer',
    outstandingCredit: 'Total Credit Owed by Customers',
    recordPayment: '+ Record Payment',
    paymentHistory: 'Credit & Payment History',
    currentBalance: 'Credit Balance Due',
    whoOwesYou: 'Customer Directory & Credit Ledger',
    searchDebtor: 'Search customers by name or phone...',
    addNewDebtor: '+ Add Customer',
    debtorName: 'Customer Full Name',
    phoneNumberOptional: 'Phone / WhatsApp Number',
    noDebtorsFound: 'No customers added yet.',
    weeklyMonthlySummary: 'Business Summary & Reports',
    summary: 'Summary & Reports',
    thisWeek: 'This Week',
    thisMonth: 'This Month',
    last7Days: 'Last 7 Days',
    last30Days: 'Last 30 Days',
    customRange: 'Custom Range',
    profit: 'Net Profit',
    loss: 'Net Loss',
    totalCreditOwed: 'Total Credit Owed',
    stockTracker: 'Stock Tracker',
    stock: 'Stock',
    addItem: 'Add Stock Item',
    quantityOnHand: 'In Stock',
    unit: 'Unit (e.g. crate, kg, packet)',
    lastRestocked: 'Last Restocked',
    settings: 'Settings',
    businessProfile: 'Company / Business Management',
    businessName: 'Business Name',
    ownerName: 'Display Name',
    businessAddress: 'Business Address / Location',
    businessCity: 'City / Town',
    ownerPhone: 'Business Phone / WhatsApp',
    downloadReceipt: 'Download Receipt (PDF)',
    pinLock: '4-Digit PIN Security',
    pinLockDescription: 'Protect your ledger when opening the app',
    language: 'Language / Mutauro / Ulimi',
    exportData: 'Backup & Export Data',
    exportDataDescription: 'Save a copy of your records offline to CSV or JSON',
    exportCsv: 'Export CSV (Excel)',
    exportJson: 'Backup Full Database (JSON)',
    seedSampleData: 'Load Market Demo Data',
    seedDataDescription: 'Demo seeding disabled in production',
    clearAllData: 'Reset Local Cache',
    quickTags: 'Quick items',
    enterPin: 'Enter 4-digit PIN',
    setNewPin: 'Set 4-digit PIN',
    pinIncorrect: 'Incorrect PIN. Try again.',
    unlockApp: 'Unlock Ledger',
    backupSuccess: 'Backup file generated and downloaded successfully!',
    offlineNotice: 'Offline-Ready • Auto-Syncs to Cloud',
    remindViaSms: 'SMS / WhatsApp Reminder',
    repaymentSuccess: 'Repayment logged successfully!',
    scanBarcode: 'Scan Barcode',
    scanToSell: 'Scan to Sell',
    barcode: 'Barcode',
    barcodeScanner: 'Camera Barcode Scanner',
    scanPrompt: 'Point camera at item barcode or QR code',
    productFound: 'Product recognized in stock!',
    productNotFound: 'New barcode scanned',
    autoRestock: 'Auto-Restock & Calculate Quantity',
    restockQuantity: 'Quantity to Add',
    costPrice: 'Cost Price (Wholesale)',
    sellingPrice: 'Selling Price',
    currentStock: 'Current Stock',
    newStockTotal: 'Calculated New Total',
    lowStockThreshold: 'Low Stock Alert Level',
    lowStock: 'Low Stock',
    outOfStock: 'Out of Stock',
    needsRestock: 'Needs Restocking',
    healthyStock: 'Healthy Stock',
    stockSuggestions: 'Your Stock Products (Quick Select)',
    noStockPrompt: 'No stock products saved on this device yet.',
    endOfDayLog: 'End of Day Sales Logs',
    endOfDayPrompt: "Save and download today's sales logs directly to your device.",
    downloadTodaysTransactions: "Download Today's Transactions",
    downloadTodaysCsv: "Download Today's CSV",
    downloadTodaysJson: "Download Today's JSON",
    backupAndExportSection: 'Backup & Export Section',
    lowStockAlertTitle: 'Low Stock Alert',
    lowStockAlertDesc: 'product(s) are below the restock threshold.',
    restockNow: 'Restock Now',
    viewStockTracker: 'View Stock Tracker',
    dailySalesLogs: "Daily Sales Logs (Today's Data)",
    fullDatabaseBackup: 'Full Database Backup (All History)',
    itemsInSale: 'Products in this Sale (Receipt Items)',
    receiptPreview: 'Receipt Preview',
    printReceipt: 'Download / Print Receipt',
    addItemToSale: '+ Add Custom Item',
    qty: 'Qty',
    unitPrice: 'Price',
    debtRepayment: 'Debt Repayment',
    collectedSales: 'Collected Daily Sales',
    creditExtended: 'On Credit (Debtors)',
    signInTitle: 'Staff / Admin Sign In',
    createBusinessTitle: 'Create Business Workspace',
    workspaceCodeOrName: 'Business Code (e.g. AB-1234) or Name',
    username: 'Username',
    pinLabel: '4-Digit Secret PIN',
    signInButton: 'Sign In to Workspace',
    createBusinessButton: 'Create Business & Admin Account',
    changeSecretPinTitle: 'Set Your Secret 4-Digit PIN',
    changeSecretPinSubtitle:
      'Your Admin assigned a temporary PIN. Please choose your own private 4-digit PIN before continuing.',
    roleAdmin: 'Admin',
    roleSupervisor: 'Supervisor',
    roleSalesRep: 'Sales Rep',
    invoicesAndQuotes: 'Invoices & Quotations',
    createInvoice: '+ New Invoice',
    createQuotation: '+ New Quotation',
    convertToInvoice: 'Convert to Invoice',
    markPaidAsSale: 'Convert to Paid Sale',
    reverseSale: 'Reverse Sale',
    requestEdit: 'Request Edit',
    pendingApprovals: 'Pending Edit Approvals',
    approve: 'Approve',
    reject: 'Reject',
    staffManagement: 'Staff Accounts & Roles',
    addStaffMember: '+ Create Staff Account',
    compileStaffReports: 'Compile Staff Daily Reports',
    downloadMyReport: 'Download My Daily Report',
    syncNow: 'Sync Now',
    logoutSwitchUser: 'Switch User / Sign Out',
    reports: 'Reports',
    notifications: 'Workspace Alerts',
    companyLogo: 'Company Logo',
    businessEmail: 'Business Email',
    viewOnlyInventory: 'View-Only Inventory',
    staffRoster: 'Workspace Team Roster',
    downloadPdf: 'Download PDF',
    noNotifications: 'No workspace notifications yet.',
    customers: 'Customers',
    summaryAndReports: 'Summary & Reports',
    expectedRepaymentDate: 'Expected Repayment Date',
    remindWhatsapp: 'Remind via WhatsApp',
    remindSms: 'Remind via SMS',
    deleteWorkspace: 'Reset / Delete Company Workspace',
    termsOfUse: 'Terms of Use',
    privacyPolicy: 'Privacy Policy',
  },
  sn: {
    appName: 'Bhuku Rangu reMari',
    tagline: 'Kunyora Mari Yebhizimusi & Vashandi',
    today: 'Nhasi',
    yesterday: 'Nezuro',
    recordSale: '+ Nyora Zvatengeswa',
    recordExpense: '+ Nyora Zvashandiswa',
    totalSales: 'Mari Yapinda (Sales)',
    totalExpenses: 'Mari Yabuda (Expenses)',
    netProfit: 'Pundutso Yanhasi (Profit)',
    netLoss: 'Kurasikirwa (Loss)',
    todayTransactions: 'Zvinyorwa Zvanhasi',
    noTransactionsToday: 'Hapasati panyorwa mari yanhasi.',
    noTransactionsRecorded: 'Hapana zvinyorwa zvawanikwa.',
    cash: 'Mari Yechioko (USD)',
    ecocash: 'EcoCash',
    onCredit: 'Zvikwereti (Chikwereti)',
    paymentMethod: 'Mabhadharirwo',
    category: 'Mhando yeMari Yabuda',
    description: 'Zvatengeswa / Tsananguro',
    descriptionOptional: 'Matengesei? (Hazvisi zvemanikidzo)',
    amount: 'Huwandu hweMari',
    save: 'Chengetedza',
    cancel: 'Kanzura',
    delete: 'Dzima',
    edit: 'Gadzirisa',
    confirmDelete: 'Une chokwadi chekudzima chinyorwa ichi?',
    debtors: 'Vatengi (Customers)',
    debtor: 'Mutengi',
    outstandingCredit: 'Mari Yese Yezvikwereti',
    recordPayment: '+ Nyora Mari Yadzoswa',
    paymentHistory: 'Nhoroondo yeZvikwereti neKubhadhara',
    currentBalance: 'Mari Yaanenge Achiri Kusara Nayo',
    whoOwesYou: 'Vatengi & Zvikwereti Zvavo',
    searchDebtor: 'Tsvaga zita kana nhamba yemutengi...',
    addNewDebtor: '+ Isa Mutengi Mutsva',
    debtorName: 'Zita reMutengi',
    phoneNumberOptional: 'Nhamba dzeFoni / WhatsApp',
    noDebtorsFound: 'Hapana vatengi vanyorwa parizvino.',
    weeklyMonthlySummary: 'Pfupiso & Magwaro (Reports)',
    summary: 'Pfupiso & Magwaro',
    thisWeek: 'Vhiki Rino',
    thisMonth: 'Mwedzi Uno',
    last7Days: 'Mazuva 7 Apfuura',
    last30Days: 'Mazuva 30 Apfuura',
    customRange: 'Mazuva Ekusarudza',
    profit: 'Pundutso (Profit)',
    loss: 'Kurasikirwa (Loss)',
    totalCreditOwed: 'Zvikwereti Zviri Kunze',
    stockTracker: 'Zvitoro / Zvigadzirwa',
    stock: 'Zviripo',
    addItem: 'Isa Chigadzirwa Chitsva',
    quantityOnHand: 'Zvasara Muzvitoro',
    unit: 'Chipimiso (semuenzaniso: crate, kg, packet)',
    lastRestocked: 'Kupedzisira Kuwedzerwa',
    settings: 'Zvirongwa (Settings)',
    businessProfile: 'Zvebhizimusi & Kambani',
    businessName: 'Zita reBhizimusi / Kambani',
    ownerName: 'Zita Rako',
    businessAddress: 'Kero yeBhizimusi / Nzvimbo',
    businessCity: 'Guta / Dhorobha (City)',
    ownerPhone: 'Nhamba dzeFoni / WhatsApp',
    downloadReceipt: 'Dhaunirodha Risiti (PDF)',
    pinLock: 'Kiyi yePIN (4-Digits)',
    pinLockDescription: 'Chengetedza bhuku rako nezita rakavanzika',
    language: 'Mutauro (Language)',
    exportData: 'Kudhaunirodha Zvinyorwa (Backup)',
    exportDataDescription: 'Chengetedza kopi yezvinyorwa zvako pa foni',
    exportCsv: 'Buritsa CSV (Excel)',
    exportJson: 'Kopi Yakazara (JSON)',
    seedSampleData: 'Isa Mienzaniso yeMusika',
    seedDataDescription: 'Demo data yakavharwa',
    clearAllData: 'Dzima Cache Pafoni',
    quickTags: 'Zvinowanzo tengeswa',
    enterPin: 'Isa PIN yako',
    setNewPin: 'Gadzira PIN itsva',
    pinIncorrect: 'PIN haisi iyo. Edza zvakare.',
    unlockApp: 'Vhura Bhuku',
    backupSuccess: 'Kopi yezvinyorwa yachengetwa zvakanaka!',
    offlineNotice: 'Inoshanda Pasina Data • Ino-sync neCloud',
    remindViaSms: 'Chiziviso cheSMS / WhatsApp',
    repaymentSuccess: 'Kudzoswa kwemari kwanyorwa zvakanaka!',
    scanBarcode: 'Skena Barcode',
    scanToSell: 'Skena Kutengesa',
    barcode: 'Barcode',
    barcodeScanner: 'Skena neKhamera',
    scanPrompt: 'Tarisa khamera pa barcode yechigadzirwa',
    productFound: 'Chigadzirwa chawanikwa muzvitoro!',
    productNotFound: 'Barcode itsva yaskenwa',
    autoRestock: 'Wedzera Chitoro neKuverenga Huwandu',
    restockQuantity: 'Huwandu huri Kuwedzerwa',
    costPrice: 'Mutengo weWholesale (Cost)',
    sellingPrice: 'Mutengo Wekutengesa',
    currentStock: 'Zviripo Parizvino',
    newStockTotal: 'Huwandu Hwazova Zvese',
    lowStockThreshold: 'Chiyero Chekuyambira Stock Ishoma',
    lowStock: 'Stock Ishoma',
    outOfStock: 'Stock Yapera',
    needsRestock: 'Inoda Kuwedzerwa',
    healthyStock: 'Stock Yakanaka',
    stockSuggestions: 'Zvinhu ZvemuStock Yenyu',
    noStockPrompt: 'Hausati wachengeta zvinhu muStock pafoni ino.',
    endOfDayLog: 'Kupera Kwezuva (Sales Logs)',
    endOfDayPrompt: 'Chengetedza nekudhaunirodha mari yanhasi pafoni yako.',
    downloadTodaysTransactions: 'Dhaunirodha Zvanyorwa Nhasi',
    downloadTodaysCsv: 'Dhaunirodha CSV Yanhasi',
    downloadTodaysJson: 'Dhaunirodha JSON Yanhasi',
    backupAndExportSection: 'Chikamu cheKudhaunirodha (Backup)',
    lowStockAlertTitle: 'Yambiro yeStock Ishoma',
    lowStockAlertDesc: 'zvigadzirwa zviri pasi pechiyero chako chestock.',
    restockNow: 'Wedzera Stock Parizvino',
    viewStockTracker: 'Ona Zvitoro Zvako',
    dailySalesLogs: 'Zvinyorwa Zvanhasi Chete',
    fullDatabaseBackup: 'Kopi Yakazara yeZvinyorwa Zvese',
    itemsInSale: 'Zvigadzirwa Zviri muReceipt',
    receiptPreview: 'Kutarisa Risiti (Receipt)',
    printReceipt: 'Dhaunirodha Risiti (PDF)',
    addItemToSale: '+ Isa Chigadzirwa Chitsva',
    qty: 'Huwandu',
    unitPrice: 'Mutengo',
    debtRepayment: 'Chikwereti Chadzoserwa',
    collectedSales: 'Mari Yapinda (Sales)',
    creditExtended: 'Zvikwereti Zvapiwa',
    signInTitle: 'Pinda Pabasa (Staff / Admin)',
    createBusinessTitle: 'Vamba Bhizimusi Idzva',
    workspaceCodeOrName: 'Code yeBhizimusi kana Zita',
    username: 'Zita reKushandisa (Username)',
    pinLabel: 'PIN Yakavanzika (4-Digits)',
    signInButton: 'Pinda Mubhuku',
    createBusinessButton: 'Vamba Bhizimusi & Admin',
    changeSecretPinTitle: 'Gadzira PIN Yako Yakavanzika',
    changeSecretPinSubtitle:
      'Admin akakupa PIN yekutanga. Sarudza PIN yako nyowani yemanhamba mana kuti uenderere mberi.',
    roleAdmin: 'Admin (Muridzi)',
    roleSupervisor: 'Supervisor (Mutariri)',
    roleSalesRep: 'Sales Rep (Mutengesi)',
    invoicesAndQuotes: 'MaInvoice & MaQuotation',
    createInvoice: '+ Invoice Idzva',
    createQuotation: '+ Quotation Idzva',
    convertToInvoice: 'Shandura kuInvoice',
    markPaidAsSale: 'Bhadhara kuSales',
    reverseSale: 'Kanzura Kutengesa (Reverse)',
    requestEdit: 'Kumbira Kugadzirisa',
    pendingApprovals: 'Zvikumbiro Zvakimirira Admin',
    approve: 'Bvuma',
    reject: 'Ramba',
    staffManagement: 'Vashandi & Masimba (RBAC)',
    addStaffMember: '+ Wedzera Mushandi',
    compileStaffReports: 'Batanidza Magwaro eVashandi',
    downloadMyReport: 'Dhaunirodha Gwaro Rangu',
    syncNow: 'Sync Izvozvi',
    logoutSwitchUser: 'Chinja Mushandi / Buda',
    reports: 'Magwaro (Reports)',
    notifications: 'Zviziviso (Alerts)',
    companyLogo: 'Logo yeKambani',
    businessEmail: 'Email yeBhizimusi',
    viewOnlyInventory: 'Kutarisa Stock Chete',
    staffRoster: 'Vashandi Vese Vebhizimusi',
    downloadPdf: 'Dhaunirodha PDF',
    noNotifications: 'Hapana zviziviso parizvino.',
    customers: 'Vatengi',
    summaryAndReports: 'Pfupiso & Magwaro',
    expectedRepaymentDate: 'Zuva Rekudzosera Mari',
    remindWhatsapp: 'Yeuchidza neWhatsApp',
    remindSms: 'Yeuchidza neSMS',
    deleteWorkspace: 'Dzima Bhizimusi Rese (Delete Workspace)',
    termsOfUse: 'Mitemo yeKushandisa',
    privacyPolicy: 'Chengetedzo yeZvinyorwa (Privacy)',
  },
  nd: {
    appName: 'Ibhuku Lemali Esikhwameni',
    tagline: 'Ukugcinwa Kwamabhuku & Abasebenzi',
    today: 'Lamuhla',
    yesterday: 'Izolo',
    recordSale: '+ Bhala Okuthengisiweyo',
    recordExpense: '+ Bhala Okuchithiweyo',
    totalSales: 'Imali Engenileyo (Sales)',
    totalExpenses: 'Imali Ephumileyo (Expenses)',
    netProfit: 'Inzuzo Yalamuhla (Profit)',
    netLoss: 'Ilahleko (Loss)',
    todayTransactions: 'Okurekhodiweyo Lamuhla',
    noTransactionsToday: 'Akukarekhodwa lutho lamuhla.',
    noTransactionsRecorded: 'Akukho okutholakeleyo.',
    cash: 'Imali Yesandla (USD)',
    ecocash: 'EcoCash',
    onCredit: 'Ngesikwelede (Credit)',
    paymentMethod: 'Indlela Yokubhadala',
    category: 'Uhlobo Lwezindleko',
    description: 'Okuthengisiweyo / Incazelo',
    descriptionOptional: 'Uthengise chukela / utamatisi? (Akubanjwanga)',
    amount: 'Inani Lemali',
    save: 'Gcina',
    cancel: 'Khansila',
    delete: 'Cima',
    edit: 'Lungisa',
    confirmDelete: 'Uqinisekile ukuthi ufuna ukucima lokhu?',
    debtors: 'Abathengi (Customers)',
    debtor: 'Umthengi',
    outstandingCredit: 'Imali Yonke Esemnyango',
    recordPayment: '+ Bhala Imali Ebuyisiweyo',
    paymentHistory: 'Imbali Yezikwelede Lokubhadala',
    currentBalance: 'Imali Asalelwe Yiyo',
    whoOwesYou: 'Abathengi & Izikwelede Zabo',
    searchDebtor: 'Dinga ibizo kumbe inombolo...',
    addNewDebtor: '+ Faka Umthengi Omutsha',
    debtorName: 'Ibizo Lomthengi',
    phoneNumberOptional: 'Inombolo Yocingo / WhatsApp',
    noDebtorsFound: 'Akula bathengi abafakiweyo khathesi.',
    weeklyMonthlySummary: 'Isifinqo & Imibiko (Reports)',
    summary: 'Isifinqo & Imibiko',
    thisWeek: 'Iviki Eli',
    thisMonth: 'Inyanga Eyi',
    last7Days: 'Insuku ezingu-7 Ezedluleyo',
    last30Days: 'Insuku ezingu-30 Ezedluleyo',
    customRange: 'Insuku Ozikhethelayo',
    profit: 'Inzuzo (Profit)',
    loss: 'Ilahleko (Loss)',
    totalCreditOwed: 'Izikwelede Ezingaphandle',
    stockTracker: 'Impahla Ekhona',
    stock: 'Impahla',
    addItem: 'Faka Impahla Entsha',
    quantityOnHand: 'Impahla Esele',
    unit: 'Isikali (isb. kg, crate, phakethe)',
    lastRestocked: 'Kucitywe Nini',
    settings: 'Izilungiselelo (Settings)',
    businessProfile: 'Ukuphathwa Kwebhizinisi',
    businessName: 'Ibizo Lebhizinisi / Inkampani',
    ownerName: 'Ibizo Lakho',
    businessAddress: 'Ikheli Lebhizinisi / Indawo',
    businessCity: 'Idolobho (City / Town)',
    ownerPhone: 'Inombolo Yocingo / WhatsApp',
    downloadReceipt: 'Khipha Irisidi (PDF)',
    pinLock: 'Ukukhiya Nge-PIN (4-Digits)',
    pinLockDescription: 'Vikela amabhuku akho ngenombolo eyimfihlo',
    language: 'Ulimi (Language)',
    exportData: 'Khipha Amarekhodi (Backup)',
    exportDataDescription: 'Gcina ikhophi yamarekhodi efowunini yakho',
    exportCsv: 'Khipha i-CSV (Excel)',
    exportJson: 'Gcina Yonke Idatha (JSON)',
    seedSampleData: 'Faka Idatha Yesibonelo',
    seedDataDescription: 'Idatha yesibonelo ayikho ku-production',
    clearAllData: 'Cima I-Cache Yefoni',
    quickTags: 'Okuvamileyo',
    enterPin: 'Faka i-PIN yakho',
    setNewPin: 'Hlela i-PIN entsha',
    pinIncorrect: 'I-PIN ayiqondanga. Zama njalo.',
    unlockApp: 'Vula Ibhuku',
    backupSuccess: 'Ikhophi yamarekhodi igcinwe kuhle!',
    offlineNotice: 'Isebenza Ngaphandle Kwe-inthanethi • Auto-Sync',
    remindViaSms: 'Umlayezo we-SMS / WhatsApp',
    repaymentSuccess: 'Imali ebuyisiweyo irekhodiwe kuhle!',
    scanBarcode: 'Skena i-Barcode',
    scanToSell: 'Skena Uthengise',
    barcode: 'I-Barcode',
    barcodeScanner: 'Isithombe se-Barcode',
    scanPrompt: 'Khomba ikhamera ku-barcode yempahla',
    productFound: 'Impahla itholakele esitokweni!',
    productNotFound: 'I-barcode entsha iskeniwe',
    autoRestock: 'Faka Impahla & Bala Inani',
    restockQuantity: 'Inani Elongezwayo',
    costPrice: 'Intengo ye-Wholesale (Cost)',
    sellingPrice: 'Intengo Yokuthengisa',
    currentStock: 'Impahla Ekhona',
    newStockTotal: 'Inani Elitsha Elipheleleyo',
    lowStockThreshold: 'Isilinganiso Sokuxwayisa Impahla Ephansi',
    lowStock: 'Impahla Iphansi',
    outOfStock: 'Impahla Ipelile',
    needsRestock: 'Idinga Ukwengezwa',
    healthyStock: 'Impahla Eqondileyo',
    stockSuggestions: 'Impahla Yasesitokweni Sakho',
    noStockPrompt: 'Awukagcini impahla esitokweni kulefowuni.',
    endOfDayLog: 'Ukuphela Kosuku (Sales Logs)',
    endOfDayPrompt: 'Gcina futhi ukhiphe amarekhodi alamuhla efowunini yakho.',
    downloadTodaysTransactions: 'Khipha Amarekhodi Alamuhla',
    downloadTodaysCsv: 'Khipha i-CSV Yalamuhla',
    downloadTodaysJson: 'Khipha i-JSON Yalamuhla',
    backupAndExportSection: 'Ingxenye Yokugcina Amarekhodi',
    lowStockAlertTitle: 'Isixwayiso Sempahla Ephansi',
    lowStockAlertDesc: 'impahla iphansi kunesilinganiso sakho sokwengeza.',
    restockNow: 'Engeza Impahla Khathesi',
    viewStockTracker: 'Khangela Impahla Yakho',
    dailySalesLogs: 'Amarekhodi Alamuhla Kuphela',
    fullDatabaseBackup: 'Ikhophi Epheleleyo Yamarekhodi Wonke',
    itemsInSale: 'Impahla Ekule-Receipt',
    receiptPreview: 'Ukubona Irisidi (Preview)',
    printReceipt: 'Khipha Irisidi (PDF)',
    addItemToSale: '+ Engeza Impahla Entsha',
    qty: 'Inani',
    unitPrice: 'Intengo',
    debtRepayment: 'Isikwelede Esihlawuliweyo',
    collectedSales: 'Imali Engenileyo (Sales)',
    creditExtended: 'Izikwelede Ezinikeziweyo',
    signInTitle: 'Ngena Emsebenzini (Staff / Admin)',
    createBusinessTitle: 'Qala Ibhizinisi Elitsha',
    workspaceCodeOrName: 'Ikhodi Yebhizinisi kumbe Ibizo',
    username: 'Ibizo Lokusebenzisa (Username)',
    pinLabel: 'I-PIN Eyimfihlo (4-Digits)',
    signInButton: 'Ngena Ebhukwini',
    createBusinessButton: 'Qala Ibhizinisi & Admin',
    changeSecretPinTitle: 'Zenzele I-PIN Yakho Eyimfihlo',
    changeSecretPinSubtitle:
      'U-Admin ukunikeze i-PIN yesikhashana. Faka eyakho i-PIN entsha yamanani amane ukuze uqhubeke.',
    roleAdmin: 'Admin (Umnikazi)',
    roleSupervisor: 'Supervisor (Umphathi)',
    roleSalesRep: 'Sales Rep (Umthengisi)',
    invoicesAndQuotes: 'Ama-Invoice & Ama-Quotation',
    createInvoice: '+ I-Invoice Entsha',
    createQuotation: '+ I-Quotation Entsha',
    convertToInvoice: 'Guqula kube yi-Invoice',
    markPaidAsSale: 'Bhadala ku-Sales',
    reverseSale: 'Buyisela Emuva (Reverse)',
    requestEdit: 'Cela Ukulungisa',
    pendingApprovals: 'Izicelo Ezilinde u-Admin',
    approve: 'Vuma',
    reject: 'Ala',
    staffManagement: 'Abasebenzi & Amandla (RBAC)',
    addStaffMember: '+ Faka Umsebenzi',
    compileStaffReports: 'Hlanganisa Imibiko Yabasebenzi',
    downloadMyReport: 'Khipha Umbiko Wami',
    syncNow: 'Sync Khathesi',
    logoutSwitchUser: 'Tshintsha Umsebenzi / Phuma',
    reports: 'Imibiko (Reports)',
    notifications: 'Izaziso (Alerts)',
    companyLogo: 'I-Logo Yenkampani',
    businessEmail: 'I-Email Yebhizinisi',
    viewOnlyInventory: 'Ukubona Impahla Kuphela',
    staffRoster: 'Abasebenzi Bonke Bebhizinisi',
    downloadPdf: 'Khipha i-PDF',
    noNotifications: 'Akukho zaziso okwamanje.',
    customers: 'Abathengi',
    summaryAndReports: 'Isifinqo & Imibiko',
    expectedRepaymentDate: 'Usuku Lokuhlawula Isikwelede',
    remindWhatsapp: 'Khumbuza nge-WhatsApp',
    remindSms: 'Khumbuza nge-SMS',
    deleteWorkspace: 'Cima Ibhizinisi Lonke (Delete Workspace)',
    termsOfUse: 'Imithetho Yokusebenzisa',
    privacyPolicy: 'Imfihlo Yedatha (Privacy)',
  },
};
