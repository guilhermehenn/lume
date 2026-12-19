// Abre a folha de transferência (saque, depósito, entre contas) e a de conferir o dinheiro da
// carteira de qualquer lugar (menu Novo, Bancos, Lançamentos, Início).

import type { ID } from '../data/types'
import { createSheet } from './cardSheets'

export interface TransferRequest {
  /** Editar uma transferência existente. */
  id?: ID
  /** Contas já escolhidas (Bancos: "Sacar", "Depositar", "Transferir"). */
  fromBankId?: ID
  toBankId?: ID
}

export interface WalletCheckRequest {
  /** A carteira (banco do tipo dinheiro em espécie). */
  bankId: ID
}

const transferSheet = createSheet<TransferRequest>()
const walletCheckSheet = createSheet<WalletCheckRequest>()

export const openTransfer = (request: TransferRequest = {}) => transferSheet.open(request)
export const closeTransfer = () => transferSheet.close()
export const useTransferSheet = () => transferSheet.use()

export const openWalletCheck = (request: WalletCheckRequest) => walletCheckSheet.open(request)
export const closeWalletCheck = () => walletCheckSheet.close()
export const useWalletCheckSheet = () => walletCheckSheet.use()
