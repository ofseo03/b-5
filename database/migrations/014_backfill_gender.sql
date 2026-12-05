-- 014: 성별이 없는 이전 가입자에게 성별 채우기
--
-- 성별은 009부터 가입할 때 받는다. 그 전에 가입한 사용자는 gender가 NULL이라,
-- 반대 성별만 고르는 추천(백엔드 recommend)에서 누구에게도 나오지 않았다.
-- 실제 성별은 알 수 없으므로 male/female 중 하나를 임의로 채운다.
--  * 가상 프로필(is_mock)은 건드리지 않는다 (010과 시드가 채운다).
--  * 한 번만 실행된다. 이후 가입자는 백엔드(service.createUser)가 성별을 필수로 받는다.
UPDATE users
   SET gender = CASE WHEN random() < 0.5 THEN 'male' ELSE 'female' END
 WHERE gender IS NULL AND NOT is_mock;
